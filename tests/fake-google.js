// In-memory stand-ins for the Google services used by apps-script/Code.gs, so the real backend
// code can run in Node. They copy the habits of Sheets that matter: text that looks like a number
// turns into one unless the cell is formatted as text, and "=" at the start is a formula.
const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');

const signed = buf => Array.from(buf, b => (b > 127 ? b - 256 : b));
const unsigned = bytes => Buffer.from(bytes.map ? bytes.map(b => b & 255) : bytes);

function createBackend({ admin = 'owner@example.com', properties = {} } = {}) {
  const state = { files: {}, books: {}, ocrText: '', gemini: null, cellImages: true, locks: 0, failAppend: false, disabled: new Set() };
  let nextId = 1;
  const id = prefix => prefix + nextId++;

  class Blob {
    constructor(bytes, type, name) { this.bytes = bytes; this.type = type; this.name = name; }
    getBytes() { return this.bytes; }
    setName(n) { this.name = n; return this; }
    getDataAsString() { return unsigned(this.bytes).toString('utf8'); }
  }
  class File {
    constructor(name, blob) { this.id = id('file'); this.name = name; this.blob = blob; this.trashed = false; state.files[this.id] = this; }
    getId() { return this.id; }
    getBlob() { return this.blob; }
    setTrashed(v) { this.trashed = v; return this; }
    moveTo(f) { this.parent = f; return this; }
  }
  class Folder {
    constructor(name) { this.id = id('folder'); this.name = name; this.folders = []; this.items = []; state.files[this.id] = this; }
    getId() { return this.id; }
    createFolder(n) { const f = new Folder(n); this.folders.push(f); return f; }
    createFile(blob) { const f = new File(blob.name, blob); this.items.push(f); return f; }
    getFoldersByName(n) { const hit = this.folders.filter(f => f.name === n); return { hasNext: () => hit.length > 0, next: () => hit.shift() }; }
  }

  const IMAGE = { type: 'IMAGE' };
  const blank = () => ({ v: '', f: 'General', formula: null });
  class Sheet {
    constructor(name) { this.name = name; this.cells = []; this.max = 1000; this.images = []; }
    cell(r, c) { const row = this.cells[r] = this.cells[r] || []; return row[c] = row[c] || blank(); }
    getName() { return this.name; }
    getMaxRows() { return this.max; }
    insertRowsAfter(after, n) {
      this.max += n;
      while (this.cells.length <= after) this.cells.push(undefined);
      this.cells.splice(after + 1, 0, ...Array(n).fill(undefined));
      this.images.forEach(i => { if (i.row > after) i.row += n; });
    }
    deleteRow(r) { this.cells.splice(r, 1); this.max--; this.images.forEach(i => { if (i.row > r) i.row--; }); }
    getLastRow() {
      for (let r = this.cells.length - 1; r > 0; r--) if ((this.cells[r] || []).some(c => c && (c.v !== '' || c.formula))) return r;
      return 0;
    }
    setFrozenRows() {} setColumnWidth() {} setRowHeight() {}
    getImages() { return this.images.slice(); }
    insertImage(blob, col, row) {
      const img = { row, w: 900, h: 1200, getWidth: () => img.w, getHeight: () => img.h, setWidth: w => { img.w = w; return img; },
        setHeight: h => { img.h = h; return img; }, getAnchorCell: () => ({ getRow: () => img.row }),
        remove: () => { this.images = this.images.filter(i => i !== img); } };
      this.images.push(img);
      return img;
    }
    getRange(r, c, nr = 1, nc = 1) { if (r + nr - 1 > this.max) throw new Error('Range is outside the sheet'); return new Range(this, r, c, nr, nc); }
  }
  class Range {
    constructor(...a) { [this.s, this.r, this.c, this.nr, this.nc] = a; }
    each(fn) { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) fn(this.s.cell(this.r + i, this.c + j), i, j); return this; }
    write(cell, v) {
      if (typeof v === 'string' && v.startsWith('=')) { cell.formula = v; cell.v = '#FORMULA'; return; }
      cell.formula = null;
      if (typeof v === 'string' && cell.f !== '@' && v.trim() !== '' && !isNaN(v)) v = Number(v);
      cell.v = v;
    }
    setValues(rows) {
      if (rows.length !== this.nr || rows.some(x => x.length !== this.nc)) throw new Error('The number of rows or columns does not match the range');
      if (state.failAppend && this.s.name === 'Reports' && this.r > 1) throw new Error('Simulated Sheets failure');
      return this.each((cell, i, j) => this.write(cell, rows[i][j]));
    }
    setValue(v) { return this.each(cell => this.write(cell, v)); }
    getValue() { return this.s.cell(this.r, this.c).v; }
    setFormula(v) { return this.each(cell => this.write(cell, v)); }
    getDisplayValues() {
      const out = Array.from({ length: this.nr }, () => []);
      this.each((cell, i, j) => { out[i][j] = cell.v && cell.v.valueType ? '' : cell.v instanceof Date ? cell.v.toDateString() : String(cell.v); });
      return out;
    }
    setNumberFormat(f) { return this.each(cell => { cell.f = f; }); }
    setNumberFormats(rows) { return this.each((cell, i, j) => { cell.f = rows[i][j]; }); }
    clearContent() { return this.each(cell => { cell.v = ''; cell.formula = null; }); }
    setFontWeight() { return this; } setVerticalAlignment() { return this; } setWrap() { return this; }
  }
  class Book {
    constructor(name) { this.id = id('book'); this.name = name; this.sheets = [new Sheet('Sheet1')]; state.books[this.id] = this; new File(name); state.files[this.id] = new File(name); }
    getId() { return this.id; }
    getUrl() { return 'https://docs.google.com/spreadsheets/d/' + this.id; }
    setSpreadsheetTimeZone() {}
    getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }
    insertSheet(n, at = this.sheets.length) { const s = new Sheet(n); this.sheets.splice(at, 0, s); return s; }
    deleteSheet(s) { this.sheets = this.sheets.filter(x => x !== s); }
  }

  const props = { ADMIN_EMAIL: admin, FIREBASE_API_KEY: 'test-key', ...properties }, cache = {};
  const digest = text => signed(crypto.createHash('sha256').update(text).digest());
  const globals = {
    console: { log() {}, warn() {}, error: (...a) => { state.lastError = a.join(' '); } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; } }) },
    LockService: { getScriptLock: () => ({
      tryLock: () => { if (state.locks) throw new Error('Lock taken twice in one request'); state.locks++; return true; }, releaseLock: () => { state.locks--; } }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => admin }) },
    DriveApp: { createFolder: n => new Folder(n), getFolderById: i => state.files[i], getFileById: i => { if (!state.files[i]) throw new Error('No such file'); return state.files[i]; } },
    Drive: { Files: { create: () => ({ id: 'ocr-doc' }), remove: () => { state.ocrRemoved = (state.ocrRemoved || 0) + 1; } } },
    DocumentApp: { openById: () => ({ getBody: () => ({ getText: () => { if (state.ocrText === null) throw new Error('Service invoked too many times for one day'); return state.ocrText; } }) }) },
    SpreadsheetApp: {
      create: n => new Book(n), openById: i => state.books[i], flush() {}, ValueType: { IMAGE },
      newCellImage: () => { const img = { valueType: IMAGE }; const b = { setSourceUrl: u => { if (!state.cellImages) throw new Error('not allowed'); img.url = u; return b; }, setAltTextTitle: () => b, build: () => img }; return b; }
    },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ text: t, setMimeType() { return this; } }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 1 }, computeDigest: (_, t) => digest(t), getUuid: () => crypto.randomUUID(),
      base64Encode: b => unsigned(b).toString('base64'), base64EncodeWebSafe: b => unsigned(b).toString('base64url'),
      base64Decode: s => signed(Buffer.from(s, 'base64')), base64DecodeWebSafe: s => signed(Buffer.from(s, 'base64url')),
      newBlob: (b, t, n) => new Blob(b, t, n),
      formatDate: d => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 19).replace('T', ' ')
    },
    UrlFetchApp: { fetch: (url, opts) => {
      const reply = (code, body) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(body) });
      if (url.includes('accounts:lookup')) {
        try {
          const claims = JSON.parse(Buffer.from(JSON.parse(opts.payload).idToken.split('.')[1], 'base64url'));
          if (claims.forged || claims.exp < Date.now() / 1000) return reply(400, { error: 'INVALID_ID_TOKEN' });
          return reply(200, { users: [{ email: claims.email, displayName: claims.name, emailVerified: claims.verified !== false, disabled: state.disabled.has(claims.email) }] });
        } catch { return reply(400, {}); }
      }
      if (url.includes('generateContent')) { state.geminiCalls = (state.geminiCalls || []).concat(url); return state.gemini(url, opts, reply); }
      throw new Error('Unexpected call to ' + url);
    } }
  };
  const context = vm.createContext(globals);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8') +
    '\n;globalThis.__test = { parseReportText_, tidyFields_, enrich_, similarity_, clean_, CLAIM_HEADERS, deviceReading_, spellWords_ };', context);
  context.setup();
  return {
    state, props, fn: context.__test,
    post: body => JSON.parse(context.doPost({ postData: { contents: JSON.stringify(body) } }).text),
    book: key => state.books[props[key]]
  };
}

const token = (email, extra = {}) => 'h.' + Buffer.from(JSON.stringify({ email, exp: Date.now() / 1000 + 3600, ...extra })).toString('base64url') + '.s';

module.exports = { createBackend, token };

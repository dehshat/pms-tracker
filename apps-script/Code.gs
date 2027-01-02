/**
 * PMS Tracker backend (Google Apps Script).
 *
 * Runs as the owner of the Google account, so engineers never get access to the
 * spreadsheets or the photo folder. Every request must carry a Firebase sign-in
 * token, and only people an admin has approved can read or write anything.
 *
 * First-time setup: see docs/SETUP.md. Script properties used:
 *   FIREBASE_API_KEY  required, the web API key of the Firebase project
 *   ADMIN_EMAIL       optional, defaults to the account that runs setup()
 *   GEMINI_API_KEY    optional, switches handwriting reading from Drive OCR to Gemini
 *   GEMINI_MODEL      optional, defaults to DEFAULT_GEMINI_MODELS[0]
 */

const DEFAULT_GEMINI_MODELS = ['gemini-helium', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'];
const TIME_ZONE = 'Asia/Kolkata';
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const KNOWN_MODELS = ['MEK-1301K', 'MEK-1305K', 'MEK-6420K', 'MEK-6420P', 'MEK-6510K', 'MEK-6550K'];
const AMC_STATUSES = ['Warranty', 'AMC', 'CAMC', 'AMC/CMC', 'Free AMC', 'Out of Warranty'];

const FIELDS = ['complaintNo', 'tsrNo', 'tsrDate', 'serialNo', 'modelNo', 'verified', 'product',
  'installDate', 'amcStatus', 'hospital', 'city', 'contact', 'phone', 'altPhone', 'address', 'state'];
const REQUIRED = { complaintNo: 'Complaint No', tsrNo: 'TSR No', tsrDate: 'TSR Date', serialNo: 'Serial No',
  modelNo: 'Model No', hospital: 'Hospital Name' };

const REPORT_COLS = ['id', 'clientId', 'status', 'createdAt', 'updatedAt', 'email', 'name', 'month']
  .concat(FIELDS, ['photoId', 'thumbId', 'reader', 'corrected']);
const USER_COLS = ['email', 'name', 'phone', 'location', 'role', 'status', 'joinedAt', 'lastSeen'];
const MACHINE_FIELDS = ['product', 'installDate', 'amcStatus', 'hospital', 'city', 'contact', 'phone',
  'altPhone', 'address', 'state'];
const MACHINE_COLS = ['serialNo', 'modelNo'].concat(MACHINE_FIELDS, ['updatedAt']);
const LOG_COLS = ['at', 'email', 'action', 'target', 'detail'];

// Same columns, in the same order, as the "PMS Claim" workbook. AMOUNT is left for the admin to fill.
// The unnamed 14th column exists in that workbook too.
const CLAIM_HEADERS = ['S. No', 'Complaint No', 'TSR NO', 'TSR DATE', 'SERIAL NO', 'Model No', 'Verified',
  'Product Description', 'AMOUNT', 'Installation Date', 'AMC / Warranty Status', 'Hospital Name', 'Taluk/City', '',
  'Contact Person', 'Telephone', 'Alternate No', 'Address', 'State',
  'PMS Report Photo', 'Full Photo', 'Uploaded By', 'Uploaded On', 'Report ID'];
const COL_AMOUNT = 9, COL_PHOTO = 20, COL_LINK = 21, COL_ID = 24;

/* ------------------------------------------------------------------ setup */

/** Run once from the Apps Script editor. Safe to run again. */
function setup() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('ADMIN_EMAIL')) props.setProperty('ADMIN_EMAIL', Session.getEffectiveUser().getEmail());

  let root;
  if (props.getProperty('ROOT_FOLDER_ID')) {
    root = DriveApp.getFolderById(props.getProperty('ROOT_FOLDER_ID'));
  } else {
    root = DriveApp.createFolder('PMS Tracker (private)');
    props.setProperty('ROOT_FOLDER_ID', root.getId());
  }
  if (!props.getProperty('PHOTO_FOLDER_ID')) {
    props.setProperty('PHOTO_FOLDER_ID', root.createFolder('Report photos').getId());
  }
  if (!props.getProperty('DB_ID')) {
    const db = SpreadsheetApp.create('PMS Database (do not edit by hand)');
    db.setSpreadsheetTimeZone(TIME_ZONE);
    DriveApp.getFileById(db.getId()).moveTo(root);
    props.setProperty('DB_ID', db.getId());
  }
  if (!props.getProperty('CLAIMS_ID')) {
    const claims = SpreadsheetApp.create('PMS Claims');
    claims.setSpreadsheetTimeZone(TIME_ZONE);
    DriveApp.getFileById(claims.getId()).moveTo(root);
    props.setProperty('CLAIMS_ID', claims.getId());
  }
  table_('Reports', REPORT_COLS);
  table_('Users', USER_COLS);
  table_('Machines', MACHINE_COLS);
  table_('Log', LOG_COLS);

  console.log('Setup done. Admin: ' + props.getProperty('ADMIN_EMAIL'));
  console.log('Claims sheet: ' + SpreadsheetApp.openById(props.getProperty('CLAIMS_ID')).getUrl());
  if (!props.getProperty('FIREBASE_API_KEY')) {
    console.log('STILL NEEDED: add the script property FIREBASE_API_KEY, or nobody can sign in.');
  }
}

/* -------------------------------------------------------------- web entry */

function doGet() {
  return json_({ ok: true, data: 'PMS Tracker backend is running.' });
}

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const action = Object.prototype.hasOwnProperty.call(ACTIONS, req.action) ? ACTIONS[req.action] : null;
    if (!action) throw fail_('BAD_REQUEST', 'Unknown action.');
    const user = currentUser_(req.token);
    if (action.access !== 'any' && user.status !== 'active') {
      throw fail_('NOT_APPROVED', 'An admin has not approved your account yet.');
    }
    if (action.access === 'admin' && user.role !== 'admin') {
      throw fail_('FORBIDDEN', 'Only an admin can do this.');
    }
    return json_({ ok: true, data: action.run(req, user) });
  } catch (err) {
    if (err.code) return json_({ ok: false, code: err.code, error: err.message, detail: err.detail });
    console.error(err.stack || err);
    return json_({ ok: false, code: 'SERVER', error: 'Something went wrong on the server. Try again.' });
  }
}

const ACTIONS = {
  me: { access: 'any', run: (req, user) => user },
  updateProfile: { access: 'any', run: updateProfile_ },
  extract: { access: 'active', run: extract_ },
  findMachine: { access: 'active', run: req => findMachine_(req.serialNo, req.modelNo) },
  saveReport: { access: 'active', run: saveReport_ },
  listReports: { access: 'active', run: listReports_ },
  updateReport: { access: 'active', run: updateReport_ },
  getPhoto: { access: 'active', run: getPhoto_ },
  stats: { access: 'active', run: stats_ },
  deleteReport: { access: 'admin', run: deleteReport_ },
  getThumbs: { access: 'admin', run: getThumbs_ },
  listUsers: { access: 'admin', run: listUsers_ },
  setUser: { access: 'admin', run: setUser_ },
  importMachines: { access: 'admin', run: importMachines_ },
  adminInfo: { access: 'admin', run: adminInfo_ }
};

/* ------------------------------------------------------- sign-in and users */

/** Checks the Firebase token with Google and returns the signed-in person's row. */
function currentUser_(token) {
  const identity = verifyToken_(token);
  const users = table_('Users', USER_COLS);
  const now = now_();
  const isOwner = identity.email === clean_(prop_('ADMIN_EMAIL')).toLowerCase();
  let user = users.find(u => u.email === identity.email);
  if (!user) {
    user = withLock_(() => {
      const again = table_('Users', USER_COLS).find(u => u.email === identity.email);
      if (again) return again;
      const created = { email: identity.email, name: identity.name, phone: '', location: '',
        role: isOwner ? 'admin' : 'engineer', status: isOwner ? 'active' : 'pending', joinedAt: now, lastSeen: now };
      table_('Users', USER_COLS).append(created);
      return created;
    });
  } else if (user.lastSeen.slice(0, 10) !== now.slice(0, 10)) {
    users.update(user, { lastSeen: now });
  }
  if (isOwner) { user.role = 'admin'; user.status = 'active'; }
  const out = {};
  USER_COLS.forEach(c => { out[c] = user[c]; });
  return out;
}

function verifyToken_(token) {
  if (!token || typeof token !== 'string') throw fail_('AUTH', 'Please sign in.');
  const cache = CacheService.getScriptCache();
  const key = 'tok_' + Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);

  const res = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' +
    encodeURIComponent(prop_('FIREBASE_API_KEY')), {
    method: 'post', contentType: 'application/json',
    payload: JSON.stringify({ idToken: token }), muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) {
    console.warn('Token check failed: ' + res.getContentText().slice(0, 300));
    throw fail_('AUTH', 'Your sign-in has expired. Please sign in again.');
  }
  const account = (JSON.parse(res.getContentText()).users || [])[0];
  if (!account || !account.email || account.disabled) throw fail_('AUTH', 'Please sign in again.');
  // Without this check, anyone could register with somebody else's address and get that person's access.
  if (!account.emailVerified) throw fail_('EMAIL_NOT_VERIFIED', 'Open the link we emailed you to confirm your address.');

  const identity = { email: account.email.toLowerCase(), name: clean_(account.displayName) };
  const claims = JSON.parse(Utilities.newBlob(
    Utilities.base64DecodeWebSafe(token.split('.')[1])).getDataAsString());
  const secondsLeft = Math.floor(claims.exp - Date.now() / 1000);
  if (secondsLeft > 1) cache.put(key, JSON.stringify(identity), Math.min(300, secondsLeft));
  return identity;
}

function updateProfile_(req, user) {
  const changes = { name: clean_(req.name, 80), phone: clean_(req.phone, 20), location: clean_(req.location, 80) };
  if (!changes.name) throw fail_('INVALID', 'Enter your name.');
  withLock_(() => {
    const users = table_('Users', USER_COLS);
    users.update(users.find(u => u.email === user.email), changes);
  });
  return Object.assign(user, changes);
}

function listUsers_() {
  const totals = {};
  activeReports_().forEach(r => {
    const t = totals[r.email] = totals[r.email] || { total: 0, last: '' };
    t.total++;
    if (r.createdAt > t.last) t.last = r.createdAt;
  });
  return table_('Users', USER_COLS).rows().map(u => {
    const out = {};
    USER_COLS.forEach(c => { out[c] = u[c]; });
    out.total = (totals[u.email] || {}).total || 0;
    out.lastUpload = (totals[u.email] || {}).last || '';
    out.owner = u.email === clean_(prop_('ADMIN_EMAIL')).toLowerCase();
    return out;
  });
}

function setUser_(req, admin) {
  const email = clean_(req.email).toLowerCase();
  if (email === clean_(prop_('ADMIN_EMAIL')).toLowerCase()) throw fail_('INVALID', 'The owner account cannot be changed.');
  if (email === admin.email) throw fail_('INVALID', 'You cannot change your own access.');
  const changes = {};
  if (req.status !== undefined) {
    if (['active', 'blocked', 'pending'].indexOf(req.status) < 0) throw fail_('INVALID', 'Unknown status.');
    changes.status = req.status;
  }
  if (req.role !== undefined) {
    if (['admin', 'engineer'].indexOf(req.role) < 0) throw fail_('INVALID', 'Unknown role.');
    changes.role = req.role;
  }
  withLock_(() => {
    const users = table_('Users', USER_COLS);
    const row = users.find(u => u.email === email);
    if (!row) throw fail_('NOT_FOUND', 'That person was not found.');
    users.update(row, changes);
    log_(admin, 'setUser', email, JSON.stringify(changes));
  });
  return listUsers_();
}

/* ---------------------------------------------------- reading a PMS report */

/**
 * Two readers look at the photo: one on the phone (sent along as `device`), one here. The one here is skipped when
 * the phone is sure of everything. `check` lists the fields a person should compare with the photo.
 */
function extract_(req) {
  const blob = imageBlob_(req.photo, 'report.jpg');
  const useGemini = !!prop_('GEMINI_API_KEY', '');
  const device = deviceReading_(req.device), machines = machines_().rows();
  let here = null;
  if (useGemini || !device || unsure_(device.sure, device.fields).length) {
    try {
      here = tidyFields_(useGemini ? readWithGemini_(blob) : parseReportText_(readWithDrive_(blob)));
    } catch (e) {
      if (!device) throw e;
      console.warn('Second reader: ' + e); // the daily limit, most likely. The phone's reading still counts.
    }
  }
  const both = device ? combine_(device, here) : { fields: here, sure: null, serialOptions: [] };
  const result = enrich_(both.fields, machines, both);
  result.reader = [device && 'device', here && (useGemini ? 'gemini' : 'drive')].filter(Boolean).join('+');
  const clash = findDuplicate_(result.fields, null);
  if (clash) result.warnings.unshift(duplicateText_(clash));
  return result;
}

const NUMBER_FIELDS = ['complaintNo', 'tsrNo', 'tsrDate', 'serialNo', 'modelNo', 'phone'];
const SHAPES = { complaintNo: /^PM\d{10}$/, tsrNo: /^\d{6}[A-Z]{0,4}$/, tsrDate: /^\d{4}-\d\d-\d\d$/, serialNo: /^\d{2,7}$/, modelNo: /^MEK-\d{4}[A-Z]$/, phone: /^[6-9]\d{9}$/ };

/** What the phone read, made safe. Null when the phone sent nothing usable. */
function deviceReading_(raw) {
  if (!raw || typeof raw !== 'object' || !raw.fields) return null;
  const f = Object.assign({}, raw.fields), sure = {}, given = raw.sure || {};
  const pin = digits_(clean_(f.pin));
  if (/^\d{6}$/.test(pin) && f.address && Number(given.pin) > 0.6) f.address = clean_(f.address) + ' - ' + pin;
  const fields = tidyFields_(f);
  FIELDS.forEach(k => { sure[k] = Math.min(1, Math.max(0, Number(given[k]) || 0)); });
  const options = (Array.isArray(raw.serialOptions) ? raw.serialOptions : []).slice(0, 8)
    .map(o => [clean_(o && o[0], 20), Number(o && o[1]) || 0]).filter(o => /^\d{2,7}$/.test(o[0]));
  return { fields: fields, sure: sure, serialOptions: options };
}

/** Fields that are too doubtful to trust. Empty optional fields are normal: people leave them blank. */
function unsure_(sure, fields) {
  return Object.keys(sure).filter(k => {
    if (k === 'verified' || k === 'product' || k === 'installDate' || k === 'altPhone') return false; // not on the form
    if (!fields[k]) return !!REQUIRED[k] || (k === 'phone' && sure[k] > 0 && sure[k] < 0.5); // something is written there
    // Hospital names are the hardest to read, so only near certainty counts.
    return sure[k] < (k === 'hospital' ? 0.96 : NUMBER_FIELDS.indexOf(k) < 0 ? 0.8 : 0.9);
  });
}

/** Two readings of one report. Agreement makes a value sure; otherwise the phone's reading wins unless it was a guess. */
function combine_(device, here) {
  if (!here) return device;
  FIELDS.forEach(k => {
    const a = device.fields[k], b = here[k], number = NUMBER_FIELDS.indexOf(k) >= 0;
    if (!b || k === 'verified' || (number && !SHAPES[k].test(b))) return;
    if (!a && device.sure[k] >= 0.9) return; // the phone is sure that nothing is written there
    const same = number ? a === b : similarity_(a, b) > 0.95;
    if (same) device.sure[k] = Math.max(device.sure[k], 0.97);
    else if (!a || device.sure[k] < (number ? 0.5 : 0.7)) { device.fields[k] = b; device.sure[k] = 0.5; }
    else if (number && device.sure[k] < 0.95) device.sure[k] = Math.min(device.sure[k], 0.8);
  });
  return device;
}

/** Google Drive's own text recognition. Free, and the photo stays in this Google account. */
function readWithDrive_(blob) {
  const doc = Drive.Files.create({ name: 'pms-ocr-temp', mimeType: 'application/vnd.google-apps.document' },
    blob, { ocrLanguage: 'en', fields: 'id' });
  try {
    return DocumentApp.openById(doc.id).getBody().getText();
  } finally {
    Drive.Files.remove(doc.id);
  }
}

function readWithGemini_(blob) {
  const text = d => ({ type: 'STRING', description: d });
  const schema = { type: 'OBJECT', properties: {
    complaintNo: text('Service Notification Number, for example PM2610012345'),
    tsrNo: text('Report No. stamped at the top, digits only'),
    tsrDate: text('Call Attend Date as DD-MM-YYYY'),
    serialNo: text('Equipment Serial No.'),
    modelNo: text('Model, for example MEK-6420P'),
    amcStatus: { type: 'STRING', enum: ['Warranty', 'AMC/CMC', 'Out of Warranty', 'Unknown'],
      description: 'Ticked Equipment Status box. Chargable Call means Out of Warranty.' },
    hospital: text('Hospital/Lab Name'), city: text('City'), contact: text('Contact Person'),
    phone: text('Tel./Mob.No.'), address: text('Address, with the Pin at the end if it is filled in'),
    state: text('State')
  } };
  schema.required = Object.keys(schema.properties);
  const payload = JSON.stringify({
    contents: [{ parts: [
      { inline_data: { mime_type: 'image/jpeg', data: Utilities.base64Encode(blob.getBytes()) } },
      { text: 'This is a photo of a handwritten Nihon Kohden technical service report. Copy each field exactly as ' +
        'written. Use an empty string when a field is blank or unreadable. Never guess a digit.' }
    ] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: schema }
  });
  const chosen = prop_('GEMINI_MODEL', '');
  const models = chosen ? [chosen] : DEFAULT_GEMINI_MODELS;
  let lastError = '';
  for (let i = 0; i < models.length; i++) {
    const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + models[i] + ':generateContent', {
      method: 'post', contentType: 'application/json', payload: payload,
      headers: { 'x-goog-api-key': prop_('GEMINI_API_KEY') }, muteHttpExceptions: true
    });
    if (res.getResponseCode() === 200) {
      const parts = (((JSON.parse(res.getContentText()).candidates || [])[0] || {}).content || {}).parts || [];
      const out = parts.filter(p => p.text && !p.thought).map(p => p.text).join('');
      if (out) return JSON.parse(out);
    }
    lastError = models[i] + ' ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 300);
    console.warn('Gemini: ' + lastError);
  }
  throw fail_('READER', 'The report reader is busy. Try again in a minute, or type the details.');
}

/** Pulls fields out of raw OCR text of the "Technical Service Report" form. */
function parseReportText_(text) {
  const t = String(text || '').replace(/\r/g, '\n').replace(/[\u2010-\u2015]/g, '-').replace(/[ \t]+/g, ' ');
  // Takes what follows a label, up to the next printed label or the end of the line.
  const stops = '(?:Report No|Service Notification|Customer ID|Call Attend|Call Close|Time ?:|Hospital ?/|Lab ?/ ?H|Address ?:|City ?:|' +
    'State ?:|Pin ?:|Breakdown|Contact Person|Department|P\\.? ?M\\.? ?S\\b|Tel\\.? ?/|Email|Application|Equipment|' +
    'Warranty|AMC|Model ?:|Serial|Problem|Site |Expired|Action)';
  const after = label => {
    const m = t.match(new RegExp(label + '\\s*[.:]*\\s*([\\s\\S]*?)(?=\\n|' + stops + '|$)', 'i'));
    return m ? m[1].replace(/^[\s:._-]+|[\s:_-]+$/g, '') : '';
  };
  const f = {};

  const pm = t.match(/P\s?M\s?[-.:]?\s?((?:[0-9OoQDIl|SsBZz]\s?){10})(?![0-9])/);
  f.complaintNo = pm ? 'PM' + digits_(pm[1]) : '';

  const top = t.split(/Call Attend|Hospital ?\/|Lab ?\/ ?H|Address ?:/i)[0].replace(/1800\s?103\s?8182/g, ' ')
    .replace(/P\s?M\s?[0-9 ]{10,}/g, ' ');
  const tsr = top.match(/(?:^|[^0-9])([0-9]{6} ?(?:[A-Z]{2,4}\b)?)(?![0-9])/) || t.match(/Report No[^\n]*\n?[^0-9\n]*([0-9]{6})(?![0-9])/i);
  f.tsrNo = tsr ? tsr[1].replace(' ', '') : '';

  const date = t.match(/(?:^|[^0-9])([0-3]?\d)\s?[-./]\s?([01]?\d)\s?[-./]\s?((?:20)?\d{2})(?![0-9])/);
  const named = t.match(/(?:^|[^0-9])([0-3]?\d)\s?[-./ ]?\s?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\s?[-./ ]?\s?((?:20)?\d{2})(?![0-9])/i);
  f.tsrDate = date ? date[1] + '-' + date[2] + '-' + date[3]
    : named ? named[1] + '-' + (MONTHS.indexOf(named[2].toUpperCase()) + 1) + '-' + named[3] : '';

  f.hospital = after('(?:Hospital ?/ ?Lab|Lab ?/ ?Hospital) Name');
  f.address = after('Address');
  f.city = after('City');
  f.state = after('State');
  f.contact = after('Contact Person');
  const pin = after('Pin').replace(/\D/g, '');
  if (/^\d{6}$/.test(pin) && f.address) f.address += ' - ' + pin;

  const tel = t.match(/Tel[^\n]{0,14}No[^\n]{0,4}?((?:[0-9OoIl]\s?){10})(?![0-9])/i) ||
    t.replace(/1800\s?103\s?8182/g, ' ').match(/(?:^|[^0-9])([6-9]\d{4}\s?\d{5})(?![0-9])/);
  f.phone = tel ? digits_(tel[1]) : '';

  const model = t.match(/M\s?E\s?K\s?-?\s?([0-9OoIlSsBZz]\s?){4}\s?-?[A-Z]?/);
  f.modelNo = model ? model[0] : after('Model');
  const serial = t.match(/Serial\.? ?No\.? ?[:.]*\s*((?:[0-9OoIl]\s?){2,7})(?![0-9])/i);
  f.serialNo = serial ? digits_(serial[1]) : '';
  return f;
}

/** Puts every value in the format the claim sheet uses. */
function tidyFields_(raw) {
  const f = {};
  FIELDS.forEach(k => { f[k] = clean_(raw[k], k === 'address' ? 300 : 120); });
  f.complaintNo = f.complaintNo.toUpperCase().replace(/[^A-Z0-9]/g, '');
  f.tsrNo = f.tsrNo.toUpperCase().replace(/[^A-Z0-9]/g, '');
  f.tsrDate = isoDate_(f.tsrDate);
  f.serialNo = f.serialNo.toUpperCase().replace(/\s/g, '');
  f.modelNo = tidyModel_(f.modelNo);
  f.installDate = dmyDate_(f.installDate);
  f.phone = tidyPhone_(f.phone);
  f.altPhone = tidyPhone_(f.altPhone);
  f.state = tidyState_(f.state);
  if (/^unknown$/i.test(f.amcStatus)) f.amcStatus = '';
  f.verified = /^doubt$/i.test(f.verified) ? 'Doubt' : 'Verified';
  if (!f.product && /^MEK/.test(f.modelNo)) f.product = 'HEMATOLOGY ANALYZER';
  return f;
}

/**
 * Fills customer details from the machine register. The paper form has no installation date or
 * alternate number, and the register spelling is the one used in past claims.
 */
function enrich_(fields, machines, reading) {
  const source = {}, warnings = [], sure = reading && reading.sure;
  spellWords_(fields, machines);
  const read = fields.serialNo;
  const near = nearSerial_(fields, machines, (reading && reading.serialOptions) || []);
  if (near) {
    const swap = !sure || sure.serialNo < 0.95;
    if (swap) { fields.serialNo = near.serialNo; fields.modelNo = near.modelNo; }
    warnings.push('Serial No was read as ' + read + '. The machine list has ' + near.serialNo + ' at this hospital' + (swap ? ', so that is filled in' : '') + '. Check it.');
  }
  FIELDS.forEach(k => { source[k] = fields[k] && k !== 'verified' ? 'report' : ''; });
  const found = matchMachine_(fields, machines);
  if (found) {
    const m = found.machine;
    const moved = found.by === 'serial' && fields.hospital && m.hospital && similarity_(fields.hospital, m.hospital) < 0.3;
    if (moved) {
      warnings.push('The report says "' + fields.hospital + '" but this machine is registered at "' + m.hospital +
        '". Check the serial number and the hospital name.');
    } else {
      // Another machine at the same hospital shares the address, but not its own history.
      const other = found.by !== 'serial' && fields.serialNo && fields.serialNo !== m.serialNo;
      MACHINE_FIELDS.filter(k => !other || ['product', 'installDate', 'amcStatus'].indexOf(k) < 0)
        .forEach(k => { if (m[k]) { fields[k] = m[k]; source[k] = 'register'; } });
      if (sure && found.by === 'serial') { sure.serialNo = sure.modelNo = read === fields.serialNo ? 1 : 0.5; }
    }
    if (found.by !== 'serial') {
      if (!fields.serialNo) { fields.serialNo = m.serialNo; source.serialNo = 'register'; }
      if (!fields.modelNo) { fields.modelNo = m.modelNo; source.modelNo = 'register'; }
      warnings.push('Customer matched by ' + found.by + ', not by serial number. Check serial and model against the photo.');
    }
  }
  const month = monthFromComplaint_(fields.complaintNo);
  if (fields.complaintNo && !month) warnings.push('Complaint No is usually PM followed by 10 digits. Check it.');
  if (month && fields.tsrDate) {
    const gap = monthIndex_(fields.tsrDate.slice(0, 7)) - monthIndex_(month);
    if (gap < 0 || gap > 2) warnings.push('TSR Date does not fit the month in the Complaint No. Check both.');
  }
  const check = sure ? unsure_(sure, fields).filter(k => source[k] !== 'register') : [];
  return { fields: fields, source: source, warnings: warnings, matched: !!found, check: check };
}

/**
 * Handwritten 4 and 9, or 1 and 7, look alike. When the serial number read is not in the machine list, but one that
 * could be read the same way is, and the hospital or phone number agrees too, returns that machine.
 */
function nearSerial_(f, machines, options) {
  if (!f.serialNo || machines.some(m => m.serialNo === f.serialNo && (!f.modelNo || m.modelNo === f.modelNo))) return null;
  const near = machines.filter(m => (!f.modelNo || m.modelNo === f.modelNo) &&
    (options.some(o => o[0] === m.serialNo && o[1] > 0.005) || looksLike_(f.serialNo, m.serialNo)) &&
    ((f.phone && (m.phone === f.phone || m.altPhone === f.phone)) || (f.hospital && m.hospital && similarity_(f.hospital, m.hospital) >= 0.55)));
  return near.length === 1 ? near[0] : null;
}

/** Same number, apart from one digit that is easily mistaken for the other. */
function looksLike_(a, b) {
  if (a.length !== b.length) return false;
  const off = a.split('').map((c, i) => c + b[i]).filter(p => p[0] !== p[1]);
  return off.length === 1 && / (49|94|17|71|27|72|06|60|38|83|56|65|35|53) /.test(' ' + off[0] + ' ');
}

// Words that are on most reports. Handwriting readers get one or two letters of them wrong.
const NAME_WORDS = ('Laboratory Laboratories Pathology Pathological Hospital Hospitals Diagnostic Diagnostics Computerised Computerized ' +
  'Clinical Centre Center Clinic Polyclinic Multispeciality Multispecialty Medical Nursing Memorial General Children Maternity ' +
  'Research Institute Healthcare Foundation Charitable Trust Blood Speciality Specialty Surgical Services Scientific Advance Advanced').split(' ');
const PLACE_WORDS = 'Complex Opposite Station Market Nagar Chowk Building Apartment Society Shopping Floor Highway Circle Hospital College'.split(' ');

/** Corrects common words, and city names already in the machine list, when they are a letter or two off. */
function spellWords_(f, machines) {
  const list = words => { const o = {}; words.forEach(w => { o[w.toLowerCase()] = w; }); return o; };
  const known = list(NAME_WORDS.concat('College'));
  const fix = (text, words) => text.replace(/[A-Za-z]{5,}/g, w => {
    // A capital L is often read as "Cu".
    const low = w.toLowerCase(), twin = low.replace(/^cu/, 'la');
    if (words[low]) return w;
    const limit = low.length >= 9 ? 3 : low.length >= 7 ? 2 : 1;
    let best = '', least = limit + 1, tie = false;
    Object.keys(words).forEach(k => {
      if (Math.abs(k.length - low.length) > limit) return;
      const d = Math.min(distance_(low, k), twin === low ? 99 : distance_(twin, k) + 0.5);
      if (d < least) { least = d; best = k; tie = false; } else if (d === least) tie = true;
    });
    if (!best || (tie && least > 1)) return w;
    return w === w.toUpperCase() ? words[best].toUpperCase() : words[best];
  });
  // Words written close together come out as one: "ShreePathologylab".
  const split = text => text.replace(/[A-Za-z]{11,}/g, w => {
    const low = w.toLowerCase();
    for (const k of ['laboratory', 'pathology', 'hospital', 'diagnostic', 'clinical', 'computerised', 'multispeciality']) {
      if (known[low] || Object.keys(known).some(x => distance_(low, x) < 3)) return w;
      const n = k.length;
      if (low.length - n < 3) continue;
      if (distance_(low.slice(0, n), k) < 2) return w.slice(0, n) + ' ' + w.slice(n).replace(/^l[oa]b$/i, 'Lab');
      if (distance_(low.slice(-n), k) < 2) return w.slice(0, -n) + ' ' + w.slice(-n);
    }
    return w;
  });
  f.hospital = split(split(f.hospital));
  f.hospital = fix(f.hospital, known).replace(/\bl[oe]{1,2}b\b/gi, 'Lab');
  f.address = fix(f.address, list(PLACE_WORDS));
  f.city = fix(f.city, list(machines.map(m => m.city).filter(c => /^[A-Za-z]{5,}$/.test(c))));
}

function distance_(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

function matchMachine_(f, machines) {
  if (f.serialNo) {
    const same = machines.filter(m => m.serialNo === f.serialNo);
    const exact = same.filter(m => m.modelNo === f.modelNo);
    if (exact.length) return { machine: exact[0], by: 'serial' };
    // Some serial numbers exist on two different models, so a bare serial only counts when it is unique.
    if (!f.modelNo && same.length === 1) { f.modelNo = same[0].modelNo; return { machine: same[0], by: 'serial' }; }
  }
  const fits = m => !f.modelNo || m.modelNo === f.modelNo;
  if (f.phone) {
    const byPhone = machines.filter(m => fits(m) && (m.phone === f.phone || m.altPhone === f.phone));
    if (byPhone.length === 1) return { machine: byPhone[0], by: 'phone number' };
  }
  if (f.hospital) {
    const scored = machines.filter(fits).map(m => ({ m: m, s: similarity_(f.hospital, m.hospital) }))
      .filter(x => x.s >= 0.75).sort((a, b) => b.s - a.s);
    if (scored.length && (scored.length === 1 || scored[0].s - scored[1].s > 0.1)) {
      return { machine: scored[0].m, by: 'hospital name' };
    }
  }
  return null;
}

function findMachine_(serialNo, modelNo) {
  const serial = clean_(serialNo).toUpperCase(), model = tidyModel_(clean_(modelNo));
  if (!serial) return null;
  const hits = machines_().rows().filter(m => m.serialNo === serial && (!model || m.modelNo === model));
  if (hits.length !== 1) return null;
  const out = {};
  ['serialNo', 'modelNo'].concat(MACHINE_FIELDS).forEach(k => { out[k] = hits[0][k]; });
  return out;
}

/* ---------------------------------------------------------- saving reports */

function saveReport_(req, user) {
  const clientId = clean_(req.clientId, 60);
  if (!clientId) throw fail_('BAD_REQUEST', 'Missing clientId.');
  const fields = checkedFields_(req.fields);
  const month = reportMonth_(fields);

  // A phone on a weak network may send the same report twice. The second call gets the first result back.
  const sentBefore = () => activeReports_().filter(r => r.clientId === clientId && r.email === user.email)[0];
  const earlier = sentBefore();
  if (earlier) return publicReport_(earlier);
  let clash = findDuplicate_(fields, null);
  if (clash) throw fail_('DUPLICATE', duplicateText_(clash));

  const photoBlob = imageBlob_(req.photo, 'photo.jpg');
  const thumbBlob = imageBlob_(req.thumb, 'thumb.jpg');
  const folder = monthFolder_(month);
  const name = (fields.complaintNo + ' ' + fields.hospital).replace(/[\\/:*?"<>|]/g, ' ').slice(0, 120);
  const photo = folder.createFile(photoBlob.setName(name + '.jpg'));
  const thumb = folder.createFile(thumbBlob.setName(name + ' (small).jpg'));
  let keepFiles = false;
  try {
    return withLock_(() => {
      const again = sentBefore();
      if (again) return publicReport_(again);
      clash = findDuplicate_(fields, null);
      if (clash) throw fail_('DUPLICATE', duplicateText_(clash));

      const now = now_();
      const report = Object.assign({ id: Utilities.getUuid(), clientId: clientId, status: 'active', createdAt: now,
        updatedAt: now, email: user.email, name: user.name || user.email, month: month, photoId: photo.getId(),
        thumbId: thumb.getId(), reader: clean_(req.reader, 20), corrected: String(Number(req.corrected) || 0) }, fields);
      addClaimRow_(report, thumbBlob, '');
      try {
        reports_().append(report);
      } catch (err) {
        removeClaimRow_(report);
        throw err;
      }
      keepFiles = true;
      if (fields.verified === 'Verified') rememberMachine_(fields);
      log_(user, 'save', report.id, fields.complaintNo);
      return publicReport_(report);
    });
  } finally {
    if (!keepFiles) { photo.setTrashed(true); thumb.setTrashed(true); }
  }
}

function updateReport_(req, user) {
  const fields = checkedFields_(req.fields);
  return withLock_(() => {
    const reports = reports_();
    const report = ownReport_(reports, req.id, user);
    const clash = findDuplicate_(fields, report.id);
    if (clash) throw fail_('DUPLICATE', duplicateText_(clash));
    const before = Object.assign({}, report);
    const changes = Object.assign({ month: reportMonth_(fields), updatedAt: now_() }, fields);
    const changed = FIELDS.filter(k => before[k] !== fields[k]).map(k => k + ': ' + before[k] + ' > ' + fields[k]);
    Object.assign(report, changes);

    const spot = findClaimRow_(before);
    if (spot && before.month === report.month) {
      writeClaimText_(spot.sheet, spot.row, report);
    } else {
      const amount = spot ? spot.sheet.getRange(spot.row, COL_AMOUNT).getValue() : '';
      addClaimRow_(report, DriveApp.getFileById(report.thumbId).getBlob(), amount);
      if (spot) removeClaimRow_(before);
    }
    reports.update(report, changes);
    if (fields.verified === 'Verified') rememberMachine_(fields);
    log_(user, 'edit', report.id, changed.join('; '));
    return publicReport_(report);
  });
}

/** Takes the report out of the claim sheet. The database row and photo are kept, marked as deleted. */
function deleteReport_(req, user) {
  return withLock_(() => {
    const reports = reports_();
    const report = ownReport_(reports, req.id, user);
    removeClaimRow_(report);
    reports.update(report, { status: 'deleted', updatedAt: now_() });
    log_(user, 'delete', report.id, report.complaintNo);
    return true;
  });
}

function checkedFields_(raw) {
  if (!raw || typeof raw !== 'object') throw fail_('BAD_REQUEST', 'Missing details.');
  const fields = tidyFields_(raw);
  const missing = Object.keys(REQUIRED).filter(k => !fields[k]).map(k => REQUIRED[k]);
  if (missing.length) throw fail_('INVALID', 'Fill in: ' + missing.join(', ') + '.');
  return fields;
}

function findDuplicate_(fields, exceptId) {
  return activeReports_().filter(r => r.id !== exceptId &&
    ((fields.complaintNo && r.complaintNo === fields.complaintNo) || (fields.tsrNo && r.tsrNo === fields.tsrNo)))
    .map(r => Object.assign({ sameComplaint: r.complaintNo === fields.complaintNo }, r))[0] || null;
}

function duplicateText_(r) {
  return 'Already uploaded: ' + (r.sameComplaint ? 'Complaint No ' + r.complaintNo : 'TSR No ' + r.tsrNo) +
    ' was saved by ' + r.name + ' on ' + dmyDate_(r.createdAt.slice(0, 10)) + '.';
}

/** The claim month is the one inside the complaint number (PM2610... is October 2026). */
function reportMonth_(fields) {
  return monthFromComplaint_(fields.complaintNo) || fields.tsrDate.slice(0, 7);
}

function monthFromComplaint_(no) {
  const m = /^PM(\d{2})(0[1-9]|1[0-2])\d{6}$/.exec(no || '');
  return m ? '20' + m[1] + '-' + m[2] : '';
}

/* -------------------------------------------------------- reading reports */

function listReports_(req, user) {
  const mine = visibleReports_(user);
  const months = Object.keys(mine.reduce((all, r) => { all[r.month] = 1; return all; }, {})).sort().reverse();
  const month = clean_(req.month) || months[0] || '';
  return { months: months, month: month,
    reports: mine.filter(r => month === 'all' || r.month === month).reverse().map(publicReport_) };
}

function getPhoto_(req, user) {
  const report = ownReport_(reports_(), req.id, user);
  return Utilities.base64Encode(DriveApp.getFileById(report.photoId).getBlob().getBytes());
}

function getThumbs_(req) {
  const ids = (req.ids || []).slice(0, 20), out = {};
  activeReports_().filter(r => ids.indexOf(r.id) >= 0).forEach(r => {
    try {
      out[r.id] = Utilities.base64Encode(DriveApp.getFileById(r.thumbId).getBlob().getBytes());
    } catch (err) {
      console.warn('Photo missing for ' + r.id + ': ' + err);
    }
  });
  return out;
}

function stats_(req, user) {
  const list = visibleReports_(user), today = now_().slice(0, 10), byMonth = {}, people = {};
  const add = (bag, key) => { bag[key] = (bag[key] || 0) + 1; };
  list.forEach(r => {
    add(byMonth, r.month);
    const p = people[r.email] = people[r.email] || { email: r.email, name: r.name, total: 0, doubt: 0, corrected: 0,
      last: '', byMonth: {} };
    p.total++;
    add(p.byMonth, r.month);
    if (r.verified === 'Doubt') p.doubt++;
    p.corrected += Number(r.corrected) || 0;
    if (r.createdAt > p.last) { p.last = r.createdAt; p.name = r.name; }
  });
  return {
    total: list.length,
    today: list.filter(r => r.createdAt.slice(0, 10) === today).length,
    thisMonth: list.filter(r => r.createdAt.slice(0, 7) === today.slice(0, 7)).length,
    doubt: list.filter(r => r.verified === 'Doubt').length,
    byMonth: byMonth,
    people: Object.keys(people).map(k => people[k]).sort((a, b) => b.total - a.total)
  };
}

function visibleReports_(user) {
  return activeReports_().filter(r => user.role === 'admin' || r.email === user.email);
}

function ownReport_(reports, id, user) {
  const report = reports.find(r => r.id === id && r.status === 'active');
  // Same answer for "not yours" and "does not exist", so ids cannot be probed.
  if (!report || (user.role !== 'admin' && report.email !== user.email)) {
    throw fail_('NOT_FOUND', 'That report was not found.');
  }
  return report;
}

function publicReport_(r) {
  const out = { id: r.id, createdAt: r.createdAt, updatedAt: r.updatedAt, email: r.email, name: r.name, month: r.month };
  FIELDS.forEach(k => { out[k] = r[k]; });
  return out;
}

/* -------------------------------------------------------- machine register */

function rememberMachine_(fields) {
  const machines = machines_();
  const row = machines.find(m => m.serialNo === fields.serialNo && m.modelNo === fields.modelNo);
  const values = { updatedAt: now_() };
  MACHINE_FIELDS.forEach(k => { if (fields[k]) values[k] = fields[k]; });
  if (row) machines.update(row, values);
  else machines.append(Object.assign({ serialNo: fields.serialNo, modelNo: fields.modelNo }, values));
}

/** Loads machines from a past claim workbook. Rows are matched on serial number and model. */
function importMachines_(req, user) {
  const incoming = (req.rows || []).slice(0, 2000);
  return withLock_(() => {
    const machines = machines_(), all = machines.rows(), index = {};
    all.forEach(m => { index[m.serialNo + '|' + m.modelNo] = m; });
    let added = 0, updated = 0, skipped = 0;
    incoming.forEach(raw => {
      const f = tidyFields_(raw);
      if (!f.serialNo || !f.modelNo) { skipped++; return; }
      const key = f.serialNo + '|' + f.modelNo;
      if (index[key]) updated++;
      else { index[key] = { serialNo: f.serialNo, modelNo: f.modelNo }; all.push(index[key]); added++; }
      MACHINE_FIELDS.forEach(k => { if (f[k]) index[key][k] = f[k]; });
      index[key].updatedAt = now_();
    });
    machines.replaceAll(all);
    log_(user, 'importMachines', '', added + ' added, ' + updated + ' updated');
    return { added: added, updated: updated, skipped: skipped, total: all.length };
  });
}

function adminInfo_() {
  return { claimsUrl: SpreadsheetApp.openById(prop_('CLAIMS_ID')).getUrl(),
    machines: machines_().rows().length, reader: prop_('GEMINI_API_KEY', '') ? 'gemini' : 'drive' };
}

/* ------------------------------------------------------------- claim sheet */

function claimSheet_(month, create) {
  const book = SpreadsheetApp.openById(prop_('CLAIMS_ID'));
  const name = MONTHS[Number(month.slice(5, 7)) - 1] + ' ' + month.slice(0, 4) + ' PMS';
  let sheet = book.getSheetByName(name);
  if (!sheet && create) {
    sheet = book.insertSheet(name, 0);
    sheet.getRange(1, 1, 1, CLAIM_HEADERS.length).setValues([CLAIM_HEADERS]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    [45, 110, 85, 90, 85, 95, 75, 170, 80, 110, 130, 260, 110, 25, 180, 110, 110, 320, 120, 130, 90, 150, 130, 90]
      .forEach((w, i) => sheet.setColumnWidth(i + 1, w));
    const blank = book.getSheetByName('Sheet1');
    if (blank && blank.getLastRow() === 0) book.deleteSheet(blank);
  }
  return sheet;
}

function addClaimRow_(report, thumbBlob, amount) {
  const sheet = claimSheet_(report.month, true);
  const ids = claimIds_(sheet);
  let last = 1, count = 0;
  ids.forEach((id, i) => { if (id) { last = i + 2; count++; } });
  // Insert right after the last report, so a totals row typed below stays below.
  sheet.insertRowsAfter(last, 1);
  const row = last + 1;
  sheet.getRange(row, 1).setNumberFormat('0').setValue(count + 1);
  sheet.getRange(row, COL_AMOUNT).setNumberFormat('0').setValue(amount);
  writeClaimText_(sheet, row, report);
  sheet.getRange(row, COL_LINK).setFormula(
    '=HYPERLINK("https://drive.google.com/file/d/' + report.photoId + '/view","Open photo")');
  sheet.getRange(row, 22, 1, 3).setNumberFormat('@').setValues([[report.name, report.createdAt, report.id]]);
  sheet.getRange(row, 1, 1, CLAIM_HEADERS.length).setFontWeight('normal').setVerticalAlignment('middle').setWrap(true);
  sheet.setRowHeight(row, 160);
  putPhoto_(sheet, row, thumbBlob);
}

/** Everything typed by people, except S. No and AMOUNT. */
function writeClaimText_(sheet, row, r) {
  const d = r.tsrDate.split('-').map(Number);
  sheet.getRange(row, 2, 1, 7).setNumberFormats([['@', /^\d+$/.test(r.tsrNo) ? '0' : '@', 'dd-mm-yyyy', '@', '@', '@', '@']])
    .setValues([[r.complaintNo, /^\d+$/.test(r.tsrNo) ? Number(r.tsrNo) : r.tsrNo, new Date(d[0], d[1] - 1, d[2]),
      r.serialNo, r.modelNo, r.verified, r.product]]);
  sheet.getRange(row, 10, 1, 10).setNumberFormat('@').setValues([[r.installDate, r.amcStatus, r.hospital, r.city, '',
    r.contact, r.phone, r.altPhone, r.address, r.state]]);
}

/** Puts the photo inside the cell. Falls back to a picture placed over the cell. */
function putPhoto_(sheet, row, blob) {
  const cell = sheet.getRange(row, COL_PHOTO);
  try {
    const image = SpreadsheetApp.newCellImage()
      .setSourceUrl('data:image/jpeg;base64,' + Utilities.base64Encode(blob.getBytes()))
      .setAltTextTitle('PMS report photo').build();
    cell.setValue(image);
    SpreadsheetApp.flush();
    if (cell.getValue().valueType === SpreadsheetApp.ValueType.IMAGE) return;
  } catch (err) {
    console.warn('In-cell photo failed, placing it over the cell: ' + err);
  }
  cell.clearContent();
  const picture = sheet.insertImage(blob, COL_PHOTO, row, 3, 3);
  const scale = Math.min(124 / picture.getWidth(), 154 / picture.getHeight());
  picture.setWidth(Math.round(picture.getWidth() * scale)).setHeight(Math.round(picture.getHeight() * scale));
}

function claimIds_(sheet) {
  const rows = sheet.getLastRow() - 1;
  return rows > 0 ? sheet.getRange(2, COL_ID, rows, 1).getDisplayValues().map(r => r[0]) : [];
}

function findClaimRow_(report) {
  const sheet = claimSheet_(report.month, false);
  if (!sheet) return null;
  const i = claimIds_(sheet).indexOf(report.id);
  return i < 0 ? null : { sheet: sheet, row: i + 2 };
}

function removeClaimRow_(report) {
  const spot = findClaimRow_(report);
  if (!spot) return;
  spot.sheet.getImages().forEach(img => { if (img.getAnchorCell().getRow() === spot.row) img.remove(); });
  spot.sheet.deleteRow(spot.row);
  let n = 0;
  claimIds_(spot.sheet).forEach((id, i) => { if (id) spot.sheet.getRange(i + 2, 1).setValue(++n); });
}

function monthFolder_(month) {
  const parent = DriveApp.getFolderById(prop_('PHOTO_FOLDER_ID'));
  const existing = parent.getFoldersByName(month);
  return existing.hasNext() ? existing.next() : parent.createFolder(month);
}

/* ---------------------------------------------------------------- database */

const reports_ = () => table_('Reports', REPORT_COLS);
const machines_ = () => table_('Machines', MACHINE_COLS);
const activeReports_ = () => reports_().rows().filter(r => r.status === 'active');

/** Small wrapper that treats one tab of the database spreadsheet as a table of text columns. */
function table_(name, cols) {
  const book = SpreadsheetApp.openById(prop_('DB_ID'));
  let sheet = book.getSheetByName(name);
  if (!sheet) {
    sheet = book.insertSheet(name);
    sheet.getRange(1, 1, sheet.getMaxRows(), cols.length).setNumberFormat('@');
    sheet.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  const line = obj => cols.map(c => (obj[c] === undefined || obj[c] === null ? '' : String(obj[c])));
  const api = {
    rows: () => {
      const count = sheet.getLastRow() - 1;
      if (count < 1) return [];
      return sheet.getRange(2, 1, count, cols.length).getDisplayValues().map((values, i) => {
        const obj = { _row: i + 2 };
        cols.forEach((c, j) => { obj[c] = values[j]; });
        return obj;
      });
    },
    find: test => api.rows().filter(test)[0],
    append: obj => {
      const row = sheet.getLastRow() + 1;
      if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 200);
      sheet.getRange(row, 1, 1, cols.length).setNumberFormat('@').setValues([line(obj)]);
    },
    update: (obj, changes) => {
      Object.assign(obj, changes);
      sheet.getRange(obj._row, 1, 1, cols.length).setNumberFormat('@').setValues([line(obj)]);
    },
    replaceAll: list => {
      if (!list.length) return;
      const missing = list.length + 1 - sheet.getMaxRows();
      if (missing > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missing);
      sheet.getRange(2, 1, list.length, cols.length).setNumberFormat('@').setValues(list.map(line));
    }
  };
  return api;
}

function log_(user, action, target, detail) {
  table_('Log', LOG_COLS).append({ at: now_(), email: user.email, action: action, target: target,
    detail: clean_(detail, 1000) });
}

/* ----------------------------------------------------------------- helpers */

function withLock_(work) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw fail_('BUSY', 'The server is busy. Try again.');
  try {
    const result = work();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function prop_(name, fallback) {
  const value = PropertiesService.getScriptProperties().getProperty(name);
  if (value) return value;
  if (fallback !== undefined) return fallback;
  console.error('Script property ' + name + ' is missing. See docs/SETUP.md.');
  throw fail_('SETUP', 'The server is not set up yet. Tell your admin: ' + name + ' is missing.');
}

function fail_(code, message, detail) {
  const err = new Error(message);
  err.code = code;
  err.detail = detail;
  return err;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function imageBlob_(base64, name) {
  if (typeof base64 !== 'string' || !base64) throw fail_('BAD_REQUEST', 'The photo is missing.');
  if (base64.length > 8000000) throw fail_('INVALID', 'The photo is too large.');
  const bytes = Utilities.base64Decode(base64);
  // Every JPEG starts with FF D8 FF. Apps Script bytes are signed.
  if ((bytes[0] & 255) !== 0xFF || (bytes[1] & 255) !== 0xD8 || (bytes[2] & 255) !== 0xFF) {
    throw fail_('INVALID', 'The photo is not a JPEG image.');
  }
  return Utilities.newBlob(bytes, 'image/jpeg', name);
}

/** Plain text only. A leading "=" would become a live formula in the spreadsheet. */
function clean_(value, max) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s=]+/, '').trim().slice(0, max || 200);
}

function now_() {
  return Utilities.formatDate(new Date(), TIME_ZONE, 'yyyy-MM-dd HH:mm:ss');
}

/** Turns letters that OCR confuses with digits back into digits. */
function digits_(s) {
  return String(s).replace(/[OoQD]/g, '0').replace(/[Il|]/g, '1').replace(/[Ss]/g, '5').replace(/B/g, '8')
    .replace(/[Zz]/g, '2').replace(/\D/g, '');
}

function dateParts_(s) {
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s), y, mo, d;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; } else {
    m = /^(\d{1,2})[-./ ]+(\d{1,2})[-./ ]+(\d{4}|\d{2})$/.exec(s);
    if (!m) return null;
    d = +m[1]; mo = +m[2]; y = +m[3] + (m[3].length === 2 ? 2000 : 0);
  }
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (y < 1990 || y > 2100 || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  const pad = n => (n < 10 ? '0' : '') + n;
  return [String(y), pad(mo), pad(d)];
}

function isoDate_(s) { const p = dateParts_(clean_(s)); return p ? p.join('-') : ''; }
function dmyDate_(s) { const p = dateParts_(clean_(s)); return p ? p.reverse().join('-') : clean_(s, 20); }
function monthIndex_(month) { return Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)); }

function tidyModel_(s) {
  const plain = clean_(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = /^MEK([0-9OQDILSBZ]{4})([A-Z]?)$/.exec(plain);
  if (!m) return clean_(s, 40).toUpperCase();
  const model = 'MEK-' + digits_(m[1].replace(/L/g, 'I')) + m[2];
  if (KNOWN_MODELS.indexOf(model) >= 0) return model;
  const near = m[2] ? [] : KNOWN_MODELS.filter(k => k.slice(0, 8) === model);
  return near.length === 1 ? near[0] : model;
}

function tidyPhone_(s) {
  const d = s.replace(/[^\d]/g, '');
  if (/^(91|0)?[6-9]\d{9}$/.test(d)) return d.slice(-10);
  return s === '#' || s === '0' ? '' : s;
}

function tidyState_(s) {
  const up = s.toUpperCase().replace(/[^A-Z ]/g, '').trim();
  const short = { MAH: 'MAHARASHTRA', MH: 'MAHARASHTRA', MAHA: 'MAHARASHTRA', GUJ: 'GUJARAT', GJ: 'GUJARAT', GA: 'GOA',
    KAR: 'KARNATAKA', KA: 'KARNATAKA', PB: 'PUNJAB', MP: 'MADHYA PRADESH', RAJ: 'RAJASTHAN', RJ: 'RAJASTHAN' };
  return short[up] || up;
}

/** 0 to 1, by shared letter pairs. Good enough for the same name spelled two ways. */
function similarity_(a, b) {
  const pairs = s => {
    const t = s.toLowerCase().replace(/laborator(y|ies)/g, 'lab').replace(/[^a-z0-9]/g, ''), out = [];
    for (let i = 0; i < t.length - 1; i++) out.push(t.substr(i, 2));
    return out;
  };
  const x = pairs(a), y = pairs(b), total = x.length + y.length;
  if (!total) return 0;
  let shared = 0;
  x.forEach(p => { const i = y.indexOf(p); if (i >= 0) { shared++; y.splice(i, 1); } });
  return 2 * shared / total;
}

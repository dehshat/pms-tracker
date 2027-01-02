const test = require('node:test'), assert = require('node:assert/strict');
const { createBackend, token } = require('./fake-google');
const ocr = require('./sample-ocr');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
const OWNER = token('owner@example.com'), ASHA = token('asha@example.com', { name: 'Asha' }), RAVI = token('ravi@example.com', { name: 'Ravi' });
const FIELDS = { complaintNo: 'PM2610016099', tsrNo: '234567', tsrDate: '2026-10-30', serialNo: '153601', modelNo: 'MEK-6420P', verified: 'Verified',
  product: 'HEMATOLOGY ANALYZER', installDate: '03-02-2021', amcStatus: 'AMC', hospital: 'Sunrise Computerised Clinical Laboratory', city: 'Alibag',
  contact: 'Mrs Patil', phone: '9000012345', altPhone: '', address: 'Station Road', state: 'MAHARASHTRA' };

function team(options) {
  const b = createBackend(options);
  b.ok = body => { const r = b.post(body); assert.equal(r.ok, true, JSON.stringify(r) + (b.state.lastError || '')); return r.data; };
  b.bad = (code, body) => { const r = b.post(body); assert.equal(r.code, code, JSON.stringify(r)); return r; };
  b.ok({ action: 'me', token: OWNER });
  for (const t of [ASHA, RAVI]) b.ok({ action: 'me', token: t });
  for (const email of ['asha@example.com', 'ravi@example.com']) b.ok({ action: 'setUser', token: OWNER, email, status: 'active' });
  b.save = (t, clientId, changes = {}) => ({ action: 'saveReport', token: t, clientId, photo: JPEG, thumb: JPEG, fields: { ...FIELDS, ...changes } });
  b.claim = name => b.book('CLAIMS_ID').getSheetByName(name);
  b.row = (sheet, r) => Array.from({ length: 24 }, (_, i) => sheet.cell(r, i + 1).v);
  return b;
}

test('only approved people get in', () => {
  const b = createBackend();
  const post = b.post;
  assert.equal(post({ action: 'me' }).code, 'AUTH');
  assert.equal(post({ action: 'me', token: token('x@example.com', { forged: true }) }).code, 'AUTH');
  assert.equal(post({ action: 'me', token: token('x@example.com', { exp: 1 }) }).code, 'AUTH');
  assert.equal(post({ action: 'me', token: token('owner@example.com', { verified: false }) }).code, 'EMAIL_NOT_VERIFIED');
  assert.equal(post({ action: 'me', token: ASHA }).data.status, 'pending');
  for (const action of ['extract', 'findMachine', 'saveReport', 'listReports', 'updateReport', 'getPhoto', 'stats', 'listUsers', 'deleteReport']) {
    assert.equal(post({ action, token: ASHA }).code, 'NOT_APPROVED', action);
  }
  assert.equal(post({ action: 'me', token: OWNER }).data.role, 'admin');
  assert.equal(post({ action: 'constructor', token: OWNER }).code, 'BAD_REQUEST');
});

test('engineers cannot use admin actions or see each other', () => {
  const b = team();
  for (const action of ['deleteReport', 'getThumbs', 'listUsers', 'setUser', 'importMachines', 'adminInfo']) b.bad('FORBIDDEN', { action, token: ASHA });
  const saved = b.ok(b.save(ASHA, 'c1'));
  assert.equal(b.ok({ action: 'listReports', token: RAVI }).reports.length, 0);
  b.bad('NOT_FOUND', { action: 'getPhoto', token: RAVI, id: saved.id });
  b.bad('NOT_FOUND', { action: 'updateReport', token: RAVI, id: saved.id, fields: FIELDS });
  assert.equal(b.ok({ action: 'getPhoto', token: ASHA, id: saved.id }), JPEG);
  assert.equal(b.ok({ action: 'listReports', token: OWNER }).reports.length, 1);
  assert.ok(!('photoId' in saved));
});

test('owner cannot be locked out, blocked people lose access at once', () => {
  const b = team();
  b.ok({ action: 'setUser', token: OWNER, email: 'asha@example.com', role: 'admin' });
  b.bad('INVALID', { action: 'setUser', token: ASHA, email: 'owner@example.com', status: 'blocked' });
  b.ok({ action: 'setUser', token: OWNER, email: 'ravi@example.com', status: 'blocked' });
  b.bad('NOT_APPROVED', { action: 'listReports', token: RAVI });
});

test('a saved report lands in the claim sheet in the workbook layout', () => {
  const b = team();
  const saved = b.ok(b.save(ASHA, 'c1'));
  const sheet = b.claim('OCT 2026 PMS');
  assert.deepEqual(b.row(sheet, 1), [...b.fn.CLAIM_HEADERS]);
  const row = b.row(sheet, 2);
  assert.deepEqual(row.slice(0, 3), [1, 'PM2610016099', 234567]);
  assert.equal(row[3].getDate(), 30);
  assert.deepEqual(row.slice(4, 19), ['153601', 'MEK-6420P', 'Verified', 'HEMATOLOGY ANALYZER', '', '03-02-2021', 'AMC',
    'Sunrise Computerised Clinical Laboratory', 'Alibag', '', 'Mrs Patil', '9000012345', '', 'Station Road', 'MAHARASHTRA']);
  assert.ok(row[19].url.startsWith('data:image/jpeg;base64,'));
  assert.equal(row[23], saved.id);
  assert.equal(b.book('CLAIMS_ID').getSheetByName('Sheet1'), null);
});

test('claim month comes from the complaint number, else the date', () => {
  const b = team();
  assert.equal(b.ok(b.save(ASHA, 'c1', { tsrDate: '2026-11-12' })).month, '2026-10');
  assert.equal(b.ok(b.save(ASHA, 'c2', { complaintNo: 'OTHER1', tsrNo: '2', tsrDate: '2026-11-12' })).month, '2026-11');
});

test('duplicates are refused, a resend is not', () => {
  const b = team();
  const first = b.ok(b.save(ASHA, 'c1'));
  assert.equal(b.ok(b.save(ASHA, 'c1')).id, first.id);
  assert.match(b.bad('DUPLICATE', b.save(RAVI, 'c2')).error, /Complaint No PM2610016099 was saved by Asha/);
  assert.match(b.bad('DUPLICATE', b.save(RAVI, 'c3', { complaintNo: 'PM2610016100' })).error, /TSR No 234567/);
  assert.equal(b.ok({ action: 'listReports', token: OWNER }).reports.length, 1);
});

test('missing or bad input is refused', () => {
  const b = team();
  assert.match(b.bad('INVALID', b.save(ASHA, 'c1', { tsrDate: '31-02-2026', hospital: ' ' })).error, /TSR Date, Hospital Name/);
  b.bad('INVALID', { ...b.save(ASHA, 'c1'), photo: Buffer.from('<script>').toString('base64') });
  b.bad('BAD_REQUEST', { ...b.save(ASHA, 'c1'), photo: '' });
});

test('typed text can never become a spreadsheet formula', () => {
  const b = team();
  b.ok(b.save(ASHA, 'c1', { hospital: '=IMPORTXML("http://x")', address: ' = 1+1', contact: '+91 1' }));
  const sheet = b.claim('OCT 2026 PMS');
  for (let c = 1; c <= 24; c++) if (c !== 21) assert.equal(sheet.cell(2, c).formula, null, 'column ' + c);
});

test('editing keeps the amount, moving month moves the row', () => {
  const b = team();
  const one = b.ok(b.save(ASHA, 'c1')), two = b.ok(b.save(ASHA, 'c2', { complaintNo: 'PM2610016100', tsrNo: '5' }));
  const oct = b.claim('OCT 2026 PMS');
  oct.cell(2, 9).v = 2475; oct.cell(4, 9).v = 'TOTAL';
  b.ok({ action: 'updateReport', token: ASHA, id: one.id, fields: { ...FIELDS, city: 'Pune' } });
  assert.equal(oct.cell(2, 13).v, 'Pune'); assert.equal(oct.cell(2, 9).v, 2475);
  b.ok({ action: 'updateReport', token: ASHA, id: one.id, fields: { ...FIELDS, complaintNo: 'PM2611016099' } });
  assert.equal(b.claim('NOV 2026 PMS').cell(2, 9).v, 2475);
  assert.equal(oct.cell(2, 24).v, two.id); assert.equal(oct.cell(2, 1).v, 1);
  b.ok(b.save(ASHA, 'c3', { complaintNo: 'PM2610016101', tsrNo: '6' }));
  assert.equal(oct.cell(3, 2).v, 'PM2610016101'); assert.equal(oct.cell(4, 9).v, 'TOTAL');
});

test('deleting takes the row out and allows a new upload', () => {
  const b = team();
  const one = b.ok(b.save(ASHA, 'c1'));
  b.ok({ action: 'deleteReport', token: OWNER, id: one.id });
  assert.equal(b.claim('OCT 2026 PMS').getLastRow(), 1);
  b.ok(b.save(ASHA, 'c9'));
});

test('if the database write fails, nothing is left behind', () => {
  const b = team();
  b.state.failAppend = true;
  b.bad('SERVER', b.save(ASHA, 'c1'));
  assert.equal(b.claim('OCT 2026 PMS').getLastRow(), 1);
  assert.ok(Object.values(b.state.files).filter(f => /PM26/.test(f.name)).every(f => f.trashed));
  assert.equal(b.state.locks, 0);
  b.state.failAppend = false;
  b.ok(b.save(ASHA, 'c1'));
});

test('photo falls back to a picture over the cell', () => {
  const b = team();
  b.state.cellImages = false;
  const one = b.ok(b.save(ASHA, 'c1'));
  const sheet = b.claim('OCT 2026 PMS');
  assert.equal(sheet.images.length, 1);
  b.ok({ action: 'deleteReport', token: OWNER, id: one.id });
  assert.equal(sheet.images.length, 0);
});

test('reads OCR text and fills the rest from the machine list', () => {
  const b = team();
  b.state.ocrText = ocr;
  const raw = b.ok({ action: 'extract', token: ASHA, photo: JPEG });
  assert.equal(raw.matched, false);
  const f = raw.fields;
  assert.deepEqual([f.complaintNo, f.tsrNo, f.tsrDate, f.serialNo, f.modelNo, f.phone, f.city, f.state],
    ['PM2610016099', '234567', '2026-10-30', '153601', 'MEK-6420P', '9000012345', 'Alibaug', 'MAHARASHTRA']);
  assert.equal(f.hospital, 'Sunrse Computerised Clinical Lab');
  assert.equal(f.address, 'Station Road - 402202');
  assert.equal(f.contact, 'Mrs. Patil Madam');
  assert.equal(f.installDate, '');
  assert.equal(b.state.ocrRemoved, 1);

  const sum = b.ok({ action: 'importMachines', token: OWNER, rows: [FIELDS, { serialNo: '', modelNo: 'x' }] });
  assert.deepEqual(sum, { added: 1, updated: 0, skipped: 1, total: 1 });
  const full = b.ok({ action: 'extract', token: ASHA, photo: JPEG });
  assert.equal(full.fields.hospital, FIELDS.hospital);
  assert.equal(full.fields.installDate, '03-02-2021');
  assert.equal(full.source.installDate, 'register');
  assert.deepEqual(full.warnings, []);
  b.ok(b.save(ASHA, 'c1'));
  assert.match(b.ok({ action: 'extract', token: ASHA, photo: JPEG }).warnings[0], /Already uploaded/);
});

test('same serial on two models is never guessed', () => {
  const b = team();
  b.ok({ action: 'importMachines', token: OWNER, rows: [{ ...FIELDS, serialNo: '1234', modelNo: 'MEK-1301K', hospital: 'A' }, { ...FIELDS, serialNo: '1234', modelNo: 'MEK-1305K', hospital: 'B' }] });
  assert.equal(b.ok({ action: 'findMachine', token: ASHA, serialNo: '1234', modelNo: '' }), null);
  assert.equal(b.ok({ action: 'findMachine', token: ASHA, serialNo: '1234', modelNo: 'mek1305k' }).hospital, 'B');
});

test('a machine registered elsewhere gives a warning, not wrong details', () => {
  const b = team();
  b.ok({ action: 'importMachines', token: OWNER, rows: [{ ...FIELDS, hospital: 'Zenith Diagnostics Nagpur' }] });
  b.state.ocrText = ocr;
  const r = b.ok({ action: 'extract', token: ASHA, photo: JPEG });
  assert.equal(r.fields.hospital, 'Sunrse Computerised Clinical Lab');
  assert.match(r.warnings[0], /registered at "Zenith/);
});

test('blank or unreadable photos still give an empty form', () => {
  const b = team();
  b.state.ocrText = '';
  const r = b.ok({ action: 'extract', token: ASHA, photo: JPEG });
  assert.equal(r.fields.complaintNo, '');
});

test('Gemini is used only with a key, and falls back to the next model', () => {
  const b = team({ properties: { GEMINI_API_KEY: 'k' } });
  b.state.gemini = (url, opts, reply) => url.includes('gemini-helium') ? reply(429, {}) :
    reply(200, { candidates: [{ content: { parts: [{ text: JSON.stringify({ complaintNo: 'PM 2610016099', tsrNo: '234567', tsrDate: '30-10-2026', modelNo: 'MEK6420P', serialNo: '153601', amcStatus: 'Unknown' }) }] } }] });
  const r = b.ok({ action: 'extract', token: ASHA, photo: JPEG });
  assert.equal(r.reader, 'gemini'); assert.equal(b.state.geminiCalls.length, 2);
  assert.deepEqual([r.fields.complaintNo, r.fields.tsrDate, r.fields.modelNo, r.fields.amcStatus], ['PM2610016099', '2026-10-30', 'MEK-6420P', '']);
});

const sureOf = (value, changes = {}) => ({ ...Object.fromEntries(Object.keys(FIELDS).map(k => [k, value])), ...changes });
const device = (fields = {}, sure = {}, serialOptions = []) => ({ fields: { ...FIELDS, installDate: '', product: '', ...fields }, sure: sureOf(1, sure), serialOptions });

test('a sure reading from the phone needs no second reader', () => {
  const b = team();
  const r = b.ok({ action: 'extract', token: ASHA, photo: JPEG, device: device({ pin: '402201' }, { pin: 1 }) });
  assert.equal(r.reader, 'device'); assert.equal(b.state.ocrRemoved || 0, 0);
  assert.equal(r.fields.complaintNo, 'PM2610016099'); assert.equal(r.fields.address, 'Station Road - 402201');
  assert.deepEqual(r.check, []);
});

test('two readers: agreeing makes sure, a guess gives way, a difference is marked', () => {
  const b = team();
  b.state.ocrText = ocr;
  const r = b.ok({ action: 'extract', token: ASHA, photo: JPEG,
    device: device({ tsrNo: '234561', serialNo: '153607', phone: '' }, { complaintNo: 0.6, tsrNo: 0.85, serialNo: 0.3, phone: 0.3 }) });
  assert.equal(r.reader, 'device+drive');
  assert.deepEqual([r.fields.complaintNo, r.fields.tsrNo, r.fields.serialNo, r.fields.phone], ['PM2610016099', '234561', '153601', '9000012345']);
  assert.deepEqual(r.check, ['tsrNo', 'serialNo', 'phone']);
  assert.equal(b.ok({ action: 'extract', token: ASHA, photo: JPEG, device: device({ phone: '' }, { tsrNo: 0.85 }) }).fields.phone, '');
});

test('the phone reading still counts when Google is out of turns', () => {
  const b = team();
  b.state.ocrText = null;
  const r = b.ok({ action: 'extract', token: ASHA, photo: JPEG, device: device({}, { tsrNo: 0.4 }) });
  assert.equal(r.reader, 'device'); assert.deepEqual(r.check, ['tsrNo']);
  b.bad('SERVER', { action: 'extract', token: ASHA, photo: JPEG });
});

test('nonsense from a phone is ignored', () => {
  const b = team();
  b.state.ocrText = ocr;
  assert.equal(b.ok({ action: 'extract', token: ASHA, photo: JPEG, device: 'x' }).reader, 'drive');
  const r = b.ok({ action: 'extract', token: ASHA, photo: JPEG, device: { fields: { hospital: { a: 1 }, serialNo: '=1+1' }, sure: { hospital: 'x' }, serialOptions: [null, ['<b>', 1]] } });
  assert.equal(r.fields.complaintNo, 'PM2610016099');
});

test('a look-alike serial number is corrected only when the hospital agrees too', () => {
  const b = team();
  b.ok({ action: 'importMachines', token: OWNER, rows: [{ ...FIELDS, serialNo: '153604' }, { ...FIELDS, serialNo: '153609', hospital: 'Zenith Diagnostics Nagpur', phone: '' }] });
  const read = (fields, sure) => b.ok({ action: 'extract', token: ASHA, photo: JPEG, device: device({ serialNo: '153609', ...fields }, sure) });
  const fixed = b.fn.enrich_({ ...FIELDS, serialNo: '153609' }, [{ ...FIELDS, serialNo: '153604' }], { sure: sureOf(0.7), serialOptions: [] });
  assert.equal(fixed.fields.serialNo, '153604'); assert.match(fixed.warnings[0], /was read as 153609/);
  const clear = b.fn.enrich_({ ...FIELDS, serialNo: '153609' }, [{ ...FIELDS, serialNo: '153604' }], { sure: sureOf(1), serialOptions: [] });
  assert.equal(clear.fields.serialNo, '153609'); assert.match(clear.warnings[0], /machine list has 153604/);
  const elsewhere = b.fn.enrich_({ ...FIELDS, serialNo: '153609' }, [{ ...FIELDS, serialNo: '153604', hospital: 'Zenith Diagnostics', phone: '' }], { sure: sureOf(0.7), serialOptions: [] });
  assert.equal(elsewhere.fields.serialNo, '153609');
  assert.match(read({}, {}).warnings[0], /registered at "Zenith/);
});

test('common words are spelled right, names are left alone', () => {
  const b = team();
  const spell = (hospital, city = '', machines = []) => { const f = { hospital, address: '', city }; b.fn.spellWords_(f, machines); return f; };
  assert.equal(spell('Surya Diggnastic Centre').hospital, 'Surya Diagnostic Centre');
  assert.equal(spell('ASHAPATHOLOGYLABOPATORY').hospital, 'ASHA PATHOLOGY LABORATORY');
  assert.equal(spell('Ravi Patholagy Cuborutery').hospital, 'Ravi Pathology Laboratory');
  assert.equal(spell('Vivekanand Manjara Trimurti').hospital, 'Vivekanand Manjara Trimurti');
  assert.equal(spell('', 'Alibng', [{ city: 'Alibag' }]).city, 'Alibag');
});

test('other ways to write the date and report number', () => {
  const b = team(), read = t => b.fn.tidyFields_(b.fn.parseReportText_(t));
  assert.equal(read('Report No.: NKI/CS/ 179000 SA\nCall Attend Date: 29/Oct/26 Time: 2').tsrDate, '2026-10-29');
  assert.equal(read('Report No.: NKI/CS/ 179000 SA\nCall Attend Date: 29/Oct/26 Time: 2').tsrNo, '179000SA');
  assert.equal(read('Lab/Hospital Name: Ravi Clinic\nAddress: X').hospital, 'Ravi Clinic');
});

test('numbers add up', () => {
  const b = team();
  b.ok(b.save(ASHA, 'c1')); b.ok(b.save(ASHA, 'c2', { complaintNo: 'PM2609000001', tsrNo: '1', tsrDate: '2026-09-04', verified: 'Doubt' }));
  b.ok(b.save(RAVI, 'c3', { complaintNo: 'PM2610000003', tsrNo: '3' }));
  const s = b.ok({ action: 'stats', token: OWNER });
  assert.deepEqual([s.total, s.today, s.doubt, s.byMonth['2026-10'], s.byMonth['2026-09']], [3, 3, 1, 2, 1]);
  assert.deepEqual(s.people.map(p => [p.name, p.total]), [['Asha', 2], ['Ravi', 1]]);
  assert.equal(b.ok({ action: 'stats', token: RAVI }).total, 1);
});

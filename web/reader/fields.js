import { sample, readCrop, readPlain } from './vision.js';
import { regroup, DIGITS, score, search, rank } from './decode.js';

const STATES = { 'ANDHRA PRADESH': ['AP'], ASSAM: [], BIHAR: [], CHHATTISGARH: ['CG'], DELHI: ['DL'], GOA: ['GA'], GUJARAT: ['GUJ', 'GJ', 'GUJRAT', 'GUJRATH', 'GUJARATH'], HARYANA: ['HR'],
  'HIMACHAL PRADESH': ['HP'], JHARKHAND: ['JH'], KARNATAKA: ['KAR', 'KA'], KERALA: ['KL'], 'MADHYA PRADESH': ['MP'], MAHARASHTRA: ['MAH', 'MH', 'MAHA', 'MS', 'MAHARASTRA'], ODISHA: ['OD'],
  PUNJAB: ['PB'], RAJASTHAN: ['RAJ', 'RJ'], 'TAMIL NADU': ['TN'], TELANGANA: ['TS', 'TG'], 'UTTAR PRADESH': ['UP'], UTTARAKHAND: ['UK'], 'WEST BENGAL': ['WB'] };
const MODELS = ['MEK-1301K', 'MEK-1305K', 'MEK-6420K', 'MEK-6420P', 'MEK-6510K', 'MEK-6550K'];
// First two digits of a PIN code say which state it is in.
const PIN_STATE = { 11: 'DELHI', 12: 'HARYANA', 13: 'HARYANA', 14: 'PUNJAB', 15: 'PUNJAB', 17: 'HIMACHAL PRADESH', 30: 'RAJASTHAN', 31: 'RAJASTHAN', 32: 'RAJASTHAN', 33: 'RAJASTHAN', 34: 'RAJASTHAN',
  36: 'GUJARAT', 37: 'GUJARAT', 38: 'GUJARAT', 39: 'GUJARAT', 40: 'MAHARASHTRA', 41: 'MAHARASHTRA', 42: 'MAHARASHTRA', 43: 'MAHARASHTRA', 44: 'MAHARASHTRA', 45: 'MADHYA PRADESH', 46: 'MADHYA PRADESH',
  47: 'MADHYA PRADESH', 48: 'MADHYA PRADESH', 49: 'CHHATTISGARH', 50: 'TELANGANA', 51: 'ANDHRA PRADESH', 52: 'ANDHRA PRADESH', 53: 'ANDHRA PRADESH', 56: 'KARNATAKA', 57: 'KARNATAKA', 58: 'KARNATAKA', 59: 'KARNATAKA',
  60: 'TAMIL NADU', 61: 'TAMIL NADU', 62: 'TAMIL NADU', 63: 'TAMIL NADU', 64: 'TAMIL NADU', 67: 'KERALA', 68: 'KERALA', 69: 'KERALA', 70: 'WEST BENGAL', 71: 'WEST BENGAL', 72: 'WEST BENGAL', 73: 'WEST BENGAL', 75: 'ODISHA', 76: 'ODISHA' };
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const LETTERS = {}, LOOK = { O: { 0: 0.7 }, C: { '(': 0.6, c: 1 }, T: { H: 0.5, h: 0.5, '+': 0.7, 1: 0.2, f: 0.4, 4: 0.2 }, N: { M: 0.3 }, A: { 4: 0.3 }, E: { F: 0.4, c: 0.2 }, I: { 1: 0.5, l: 0.5 }, S: { 5: 0.5 } };
for (let i = 65; i < 91; i++) { const c = String.fromCharCode(i); LETTERS[c] = Object.assign({}, LOOK[c], { [c]: 1, [c.toLowerCase()]: 1 }); }
const SLASH = { '/': 1, '-': 1, '.': 0.8, '~': 1, '|': 1, 1: 0.4, l: 0.6, I: 0.6, ' ': 0.3, _: 0.7, ':': 0.5, ',': 0.5, r: 0.3, '(': 0.3, ')': 0.3 };
const pad = n => String(n).padStart(2, '0');

/**
 * Reads every answer on the form. Returns {fields, sure, serialOptions, spots, raw}: the values, how sure each one is
 * (0 to 1), other possible serial numbers, and where on the picture each value was found.
 */
export async function readFields(models, img, form, today = new Date()) {
  const ch = models.carefulChars, strips = {}, spot = {}, out = {}, sure = {}, raw = {};
  /** Cuts a strip out of the sheet, 48 high, and reads it. */
  const strip = async (x0, x1, y, half, wide = 1) => {
    const k = 24 / half, w = Math.round((x1 - x0) * k * wide);
    // Working out the bend of the paper is slow, so do it every 32 pixels and go straight in between.
    const n = Math.ceil(w / 32) + 2, [top, low] = [y - half, y + half].map(h => Array.from({ length: n }, (_, i) => form.place(x0 + i * 32 / k / wide, h)));
    const at = (u, v) => {
      const i = Math.floor(u / 32), a = u / 32 - i, b = v / 48, p = top[i], q = top[i + 1], r = low[i], s = low[i + 1];
      return [(p[0] * (1 - a) + q[0] * a) * (1 - b) + (r[0] * (1 - a) + s[0] * a) * b, (p[1] * (1 - a) + q[1] * a) * (1 - b) + (r[1] * (1 - a) + s[1] * a) * b];
    };
    return readCrop(models.careful, sample(img, w, 48, at), w);
  };
  /** The lines of handwriting found in a place tell where it starts, ends and how high it sits. */
  const ink = (x0, x1, y, reach = 17) => form.lines.filter(l => {
    const m = (l.y0 + l.y1) / 2, over = Math.min(l.x1, x1) - Math.max(l.x0, x0);
    return Math.abs(m - y) < reach && over > 12 && l.y1 - l.y0 < 75;
  });
  await Promise.all(Object.entries(form.layout.places).map(async ([name, [a, b, y, old]]) => {
    const x0 = form.old && old ? old : a, found = ink(x0, b, y), views = [];
    let x1 = b;
    if (found.length) {
      x1 = Math.min(b, Math.max(...found.map(l => l.x1)) + 45);
      const weight = found.map(l => Math.min(l.x1, b) - Math.max(l.x0, x0)), sum = weight.reduce((p, q) => p + q, 0);
      const top = found.reduce((p, l, i) => p + l.y0 * weight[i], 0) / sum, end = found.reduce((p, l, i) => p + l.y1 * weight[i], 0) / sum;
      views.push([(top + end) / 2, Math.max(17, Math.min(30, (end - top) / 2))]);
    } else if (x1 - x0 > 500) x1 = x0 + 500;
    views.push([y, 24], [y + 1, 20]);
    if (!found.length) views.push([y - 2, 29]);
    spot[name] = [x0, x1, ...views[0]];
    const look = async ([m, half]) => afterLabel(await strip(x0, x1, m, half), ch);
    strips[name] = await Promise.all(views.slice(0, 2).map(look));
    raw[name] = strips[name].map(r => readPlain(r, ch));
    // Two clear looks that say the same are enough.
    const [p, q] = raw[name];
    if (p.text === q.text && (!p.text || Math.min(p.score, q.score) > 0.93)) return;
    for (const rows of await Promise.all(views.slice(2).map(look))) { strips[name].push(rows); raw[name].push(readPlain(rows, ch)); }
  }));
  const grid = (name, groups, empty, tail) => strips[name].map(r => Object.assign(regroup(r, ch, groups, empty), { tail }));
  const choose = (name, may, done, prior, empty, full) => {
    const g = grid(name, DIGITS, empty, !!full), list = new Set();
    g.forEach(x => search(x, may, 12, 40, full).forEach(s => {
      if (done(s)) list.add(s);
      // Two equal digits side by side are easily read as one.
      else if (full && s.length === full - 1) for (let i = 1; i < s.length; i++) { const t = s.slice(0, i) + s[i - 1] + s.slice(i); if (may(t) && done(t)) list.add(t); }
    }));
    return rank(g, [...list], prior);
  };
  const numbers = async (name, ...rule) => {
    const first = choose(name, ...rule);
    if (first.length && first[0].chance > 0.9) return first;
    // Not sure: look again, wider apart so that neighbouring strokes separate, and a little higher and lower.
    const [x0, x1, m, half] = spot[name];
    const more = [[0, half, 1.35], [-3, half, 1.15], [3, half + 2, 1.35]].map(([dy, size, wide]) => strip(x0, x1, m + dy, size, wide));
    for (const r of await Promise.all(more)) { const rows = afterLabel(r, ch); strips[name].push(rows); raw[name].push(readPlain(rows, ch)); }
    return choose(name, ...rule);
  };
  /** Views that disagree on a digit mean the handwriting is unclear, however sure the best answer looks. */
  const agree = (name, text, chance) => {
    const views = raw[name].map(r => r.text.replace(/\D/g, '')).filter(t => t.length >= text.length);
    return views.length && views.every(t => t.endsWith(text)) ? chance : chance * 0.85;
  };
  const best = name => raw[name].slice().sort((p, q) => q.score - p.score)[0];
  const put = (k, v, c) => { out[k] = v; sure[k] = Math.round(c * 100) / 100; };
  const digitsSeen = name => Math.max(...raw[name].map(r => (r.text.match(/[0-9]/g) || []).length));

  // Complaint number: PM, year, month, six digits.
  const mNow = today.getFullYear() * 12 + today.getMonth(), starts = new Set(['']);
  for (let i = -1; i < 24; i++) { const m = mNow - i, t = pad(Math.floor(m / 12) % 100) + pad(m % 12 + 1); for (let n = 1; n <= 4; n++) starts.add(t.slice(0, n)); }
  const ago = s => mNow - ((2000 + Number(s.slice(0, 2))) * 12 + Number(s.slice(2, 4)) - 1);
  let list = digitsSeen('complaintNo') < 5 ? [] : await numbers('complaintNo', s => s.length <= 10 && starts.has(s.slice(0, 4)) && /^(....)?([0-3]|0[1-9]|[12][0-9]|3[01])?$/.test(s.length > 4 ? s.slice(0, 6) : ''), s => s.length === 10,
    s => -0.25 * Math.abs(ago(s)), ' .,-_:;\'"~`*=+^PpMmRr', 10);
  put('complaintNo', list.length ? 'PM' + list[0].text : '', list.length ? agree('complaintNo', list[0].text, list[0].chance) : 0);

  // Date: every day it could be, in every way people write it, on both date lines.
  put('tsrDate', '', 0);
  if (Math.max(digitsSeen('attend'), digitsSeen('close')) >= 3) {
    const g = Object.assign({}, DIGITS, LETTERS, { '/': SLASH }), A = grid('attend', g, ' .,_:;\'"`*=+^'), C = grid('close', g, ' .,_:;\'"`*=+^');
    const from = list.length && list[0].chance > 0.35 ? new Date(2000 + Number(list[0].text.slice(0, 2)), Number(list[0].text.slice(2, 4)) - 1, 1) : new Date(today - 120 * 864e5);
    const ticket = list.length && list[0].chance > 0.35 ? new Date(2000 + Number(list[0].text.slice(0, 2)), Number(list[0].text.slice(2, 4)) - 1, Number(list[0].text.slice(4, 6))) : null, days = [];
    for (let d = new Date(from); d <= today && days.length < 120; d.setDate(d.getDate() + 1)) days.push(new Date(d));
    const ways = d => {
      const D = pad(d.getDate()), M = pad(d.getMonth() + 1), Y = String(d.getFullYear()), N = MONTHS[d.getMonth()], o = [];
      for (const dd of D[0] === '0' ? [D, D[1]] : [D]) {
        for (const mm of M[0] === '0' ? [M, M[1], N] : [M, N]) o.push(`${dd}/${mm}/${Y}`, `${dd}/${mm}/${Y.slice(2)}`);
        o.push(`${dd}${N}${Y}`, `${dd}/${M}/`, `${dd}/${M}`);
      }
      return o;
    };
    // Slashes can be lost altogether. Possible, but a worse match than a date with them.
    const bare = d => { const D = pad(d.getDate()), M = pad(d.getMonth() + 1), Y = String(d.getFullYear()); return [Y, Y.slice(2)].flatMap(y => [`${D}${M}${y}`, `${D}/${M}${y}`, `${D}${M}/${y}`]); };
    const line = grids => grids.map(x => { const s = days.map(d => Math.max(...ways(d).map(t => score(x, t)), ...bare(d).map(t => score(x, t) - 5))), t = Math.max(...s), e = s.map(v => Math.exp((v - t) * 0.6)), sum = e.reduce((a, b) => a + b, 0); return e.map(v => Math.log(v / sum * 0.95 + 0.05 / days.length)); });
    if (days.length) {
      const all = line(A).concat(line(C)), total = days.map((d, i) => all.reduce((a, l) => a + l[i], ticket && d < ticket ? -1.5 : 0)), t = Math.max(...total), i = total.indexOf(t);
      put('tsrDate', `${days[i].getFullYear()}-${pad(days[i].getMonth() + 1)}-${pad(days[i].getDate())}`, 1 / total.reduce((a, v) => a + Math.exp(v - t), 0));
    }
  }

  // Report number: a stamp, so its height on the page varies. Engineers add letters by hand, as in 179000MAHA.
  const S = form.layout.stamp, [s0, s1] = S.x, marks = [];
  const [Y0, M0, D0] = out.tsrDate.split('-'), dates = !Y0 ? '' : [D0, String(+D0)].flatMap(d => ['', '1'].flatMap(s => [Y0, Y0.slice(2)].map(y => d + s + M0 + s + y + '00'))).join(' ');
  const isDate = s => [0, 1].some(i => dates.includes(s.slice(i, i + 5)));
  const stamp = ink(s0 + 16, s1 - 10, S.middle, S.reach).filter(l => l.x1 > s0 + 66).map(l => [(l.y0 + l.y1) / 2, Math.max(22, Math.min(34, (l.y1 - l.y0) / 2))]);
  for (const rows of await Promise.all(S.y.map(v => [v, S.reach > 20 ? 27 : 20]).concat(stamp, stamp.map(s => [s[0] - 2, s[1] + 4])).map(v => strip(s0, s1, ...v)))) {
    const p = readPlain(rows, ch), t = p.text.replace(/[\s.,:]/g, '');
    if (!/[0-9OSIl]{5}/.test(t)) continue;
    // Exactly six digits is a good look at the stamp. Anything longer has the date line in it as well.
    marks.push({ g: Object.assign(regroup(rows, ch, DIGITS), { tail: true, weight: !/^\D{0,2}[0-9OSIl]{6}[A-Za-z58]{0,4}$/.test(t) ? 0.25 : /[-\/]/.test(p.text) ? 0.15 : 1 }), plain: p.text, t, score: p.score });
  }
  raw.tsrNo = marks.map(m => ({ text: m.plain, score: m.score }));
  const nums = new Set(); marks.forEach(m => search(m.g, s => s.length <= 6, 8, 40, 6).forEach(s => { if (s.length === 6) nums.add(s); }));
  const stamps = rank(marks.map(m => m.g), [...nums], s => isDate(s) ? -12 : 0);
  if (stamps.length) {
    let good = 0, tailed = 0; const tails = {};
    marks.filter(m => m.g.weight === 1).forEach(m => {
      good++;
      const e = m.t.replace(/^\D{0,2}[0-9OSIl]{6}/, '').toUpperCase().replace(/5/g, 'S').replace(/8/g, 'B');
      if (e) { tailed++; tails[e] = (tails[e] || 0) + m.score; }
    });
    const end = tailed * 2 > good ? Object.entries(tails).sort((a, b) => b[1] - a[1])[0][0] : '';
    put('tsrNo', stamps[0].text + end, stamps[0].chance * (marks.some(m => m.g.weight === 1 && !m.t.includes(stamps[0].text)) ? 0.85 : 1) * (tailed ? 0.6 : 1) * (good ? 1 : 0.5));
  } else put('tsrNo', '', 0);

  list = digitsSeen('phone') < 5 ? [] : await numbers('phone', s => s.length <= 10 && /^[6-9]/.test(s), s => s.length === 10, undefined, undefined, 10);
  put('phone', list.length ? list[0].text : '', list.length ? agree('phone', list[0].text, list[0].chance) : digitsSeen('phone') ? 0.3 : 1);
  list = digitsSeen('pin') < 3 ? [] : await numbers('pin', s => s.length <= 6 && /^[1-9]/.test(s), s => s.length === 6, undefined, undefined, 6);
  put('pin', list.length ? list[0].text : '', list.length ? list[0].chance : 1);

  const K = ['K', 'IC', '1C', '/C', 'I<', '1<', 'LC', '/<', 'R', 'IK'];
  const mg = grid('modelNo', Object.assign({}, DIGITS, LETTERS, { '/': { '/': 1, '|': 1 }, '<': { '<': 1, '(': 1 } }));
  const spell = m => K.flatMap(a => m.endsWith('K') ? K.map(b => 'ME' + a + m.slice(4, 8) + b) : ['ME' + a + m.slice(4, 8) + 'P']);
  const mr = MODELS.map(m => ({ m, s: mg.reduce((a, g) => a + Math.max(-60, ...spell(m).map(t => score(g, t))), 0) / mg.length })).sort((a, b) => b.s - a.s);
  // A scrap of a word still points to the nearest known machine. A clear, different word is another product: keep it.
  const word = best('modelNo').text.replace(/\W/g, '').length, known = word > 1 && (word < 5 || mr[0].s > -45);
  put('modelNo', known ? mr[0].m : best('modelNo').text, known && word > 3 ? 1 / mr.reduce((a, o) => a + Math.exp((o.s - mr[0].s) * 0.6), 0) * (mr[0].s < -22 ? 0.5 : 1) : 0.1);

  list = await numbers('serialNo', s => s.length <= 7, s => s.length >= 2);
  list.forEach(o => { if (/^0+\d\d/.test(o.text)) o.text = o.text.replace(/^0+/, ''); });
  put('serialNo', list.length ? list[0].text : '', list.length ? agree('serialNo', list[0].text, list[0].chance) : 0);
  const serialOptions = list.slice(0, 6).map(o => [o.text, Math.round(o.chance * 1000) / 1000]);

  const region = sure.pin > 0.6 && out.pin ? (/^403/.test(out.pin) ? 'GOA' : PIN_STATE[out.pin.slice(0, 2)]) : '';
  const sg = grid('state', LETTERS), names = Object.entries(STATES).flatMap(([n, short]) => [n, ...short].map(t => [n, t.replace(/ /g, '')]));
  const sr = names.map(([n, t]) => ({ n, s: sg.reduce((a, g) => a + Math.max(-60, score(g, t)), 0) / sg.length + (n === 'MAHARASHTRA' ? 1.5 : 0) + (n === region ? 9 : 0) })).sort((a, b) => b.s - a.s);
  const other = sr.find(o => o.n !== sr[0].n), wrote = best('state').text.length > 1;
  put('state', wrote || region ? sr[0].n : '', wrote || region ? 1 / (1 + Math.exp((other.s - sr[0].s) * 0.5)) : 0);

  // The hospital name is often written in big, wide apart words. Reading them one group at a time keeps the gaps.
  const [h0, h1, hy] = form.layout.places.hospital;
  const groups = ink(h0, h1, hy, 15).filter(l => l.x1 - h0 > 30 && l.x1 - l.x0 > 14).sort((p, q) => p.x0 - q.x0);
  const parts = (await Promise.all(groups.map(async l => readPlain(afterLabel(await strip(Math.max(l.x0 - 12, h0 - 4), Math.min(l.x1 + 12, h1 + 40),
    (l.y0 + l.y1) / 2, Math.max(17, (l.y1 - l.y0) / 2 + 2)), ch), ch)))).filter(p => p.text && p.score > 0.45);
  const size = t => t.replace(/[^A-Za-z0-9]/g, '').length, all = parts.reduce((n, p) => n + p.text.length, 0), whole = best('hospital');
  const apart = { text: parts.map(p => p.text).join(' '), score: parts.reduce((n, p) => n + p.score * p.text.length, 0) / (all || 1) };
  if (apart.score > whole.score - 0.06 && size(apart.text) >= size(whole.text) - 1) raw.hospital.unshift({ text: apart.text, score: Math.max(apart.score, whole.score) });

  for (const k of ['hospital', 'address', 'city', 'contact']) {
    const b = best(k);
    put(k, b.text.replace(/^[^A-Za-z0-9(]+|[\s:_|.,-]+$/g, '').replace(/([a-z]{2})([A-Z][a-z])/g, '$1 $2').replace(/([a-z])([.,])([A-Za-z])/g, '$1$2 $3').replace(/ +([,.)])/g, '$1'), b.score);
  }
  const box = (x0, x1, y, half) => {
    const p = [[x0, y - half], [x1, y - half], [x1, y + half], [x0, y + half]].map(c => form.place(c[0], c[1]));
    const [X, Y] = [0, 1].map(k => p.map(c => c[k] / (k ? img.height : img.width))), edge = v => Math.round(Math.min(1, Math.max(0, v)) * 1e4) / 1e4;
    return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)].map(edge);
  };
  const spots = Object.fromEntries(Object.keys(out).filter(k => spot[k]).map(k => [k, box(...spot[k])]));
  spots.tsrNo = box(s0, s1, S.middle, S.reach);
  spots.tsrDate = box(...spot.attend);
  spots.amcStatus = box(form.layout.boxes.x[0] - 20, form.layout.boxes.x[2] + 60, form.layout.boxes.y + 11, 20);
  return { fields: out, sure, raw, serialOptions, spots };
}

/** Drops the end of a printed label ("No.:", "Name:") that was caught at the left edge of a strip. */
function afterLabel(rows, chars) {
  const limit = Math.min(rows.length * 0.3, 16), colon = chars.indexOf(':');
  let cut = 0, before = 0;
  for (let t = 0; t < limit; t++) {
    let k = 0; for (let i = 1; i < rows[t].length; i++) if (rows[t][i] > rows[t][k]) k = i;
    if (k === colon) cut = t + 1; else if (k && !cut) before++;
  }
  return cut && before < 12 ? rows.slice(cut) : rows;
}

/** Which of the three status boxes is ticked: the one with the most ink inside it and just left of it. */
export function readStatus(img, form) {
  const w = 100, h = 50, ink = form.layout.boxes.x.map(box => {
    const rgb = sample(img, w, h, (x, y) => form.place(box - 42 + x, form.layout.boxes.y - 14 + y)), grey = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) grey[i] = rgb[i * 3] * 0.3 + rgb[i * 3 + 1] * 0.59 + rgb[i * 3 + 2] * 0.11;
    // Dark compared with the paper right around it, so shadows do not count.
    const dark = new Uint8Array(w * h), order = Float32Array.from(grey).sort(), range = order[Math.floor(w * h * 0.7)] - order[Math.floor(w * h * 0.03)];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const near = [];
      for (let j = -12; j <= 12; j += 4) for (let i = -12; i <= 12; i += 4) { const X = x + i, Y = y + j; if (X >= 0 && X < w && Y >= 0 && Y < h) near.push(grey[Y * w + X]); }
      near.sort((a, b) => a - b);
      dark[y * w + x] = grey[y * w + x] < near[Math.floor(near.length * 0.75)] - Math.max(18, range * 0.42) ? 1 : 0;
    }
    // Settle on the printed square first: 26 by 22 units.
    let bx = 42, by = 14, top = -1;
    for (let y = 8; y <= 20; y++) for (let x = 34; x <= 50; x++) {
      let n = 0;
      for (let i = 0; i <= 26; i++) n += dark[y * w + x + i] + dark[(y + 22) * w + x + i];
      for (let j = 0; j <= 22; j++) n += dark[(y + j) * w + x] + dark[(y + j) * w + x + 26];
      n -= (Math.abs(x - 42) + Math.abs(y - 14)) * 0.5;
      if (n > top) { top = n; bx = x; by = y; }
    }
    let inside = 0, side = 0;
    for (let y = 5; y <= 17; y++) for (let x = 5; x <= 21; x++) inside += dark[(by + y) * w + bx + x];
    for (let y = by + 1; y <= by + 21; y++) {
      let n = 0;
      for (let x = Math.max(0, bx - 34); x <= bx - 5; x++) n += dark[y * w + x];
      if (n < 20) side += n; // a full row is a printed line, not a tick
    }
    return inside + side;
  });
  const names = ['Warranty', 'AMC/CMC', 'Out of Warranty'], order = [0, 1, 2].sort((p, q) => ink[q] - ink[p]), a = ink[order[0]], b = ink[order[1]];
  return { value: a > 18 && a > b * 1.4 ? names[order[0]] : '', sure: a > 18 ? Math.min(1, (a / (b + 8)) / 2.5) : 0, ink };
}

import { fitMap, applyMap, sample, quad, findText, readCrop, readPlain } from './vision.js';

// Two layouts of the "Technical Service Report" form, in the units of a reference sheet. `words`: printed words with
// their left edge, right edge and middle height. `places`: where each answer is written, as left, right, middle
// height; a fourth number is the left edge on the CS/02/01 printing of the same layout. `boxes`: the three status
// squares. `stamp`: where the report number can be.
export const LAYOUTS = [{
  words: {
    'nihon kohden india private limited': [567, 1240, 246], 'technical service report': [681, 1133, 292], 'form no cs 02 0': [781, 0, 334],
    'toll free number 1800 103 8182': [1156, 1674, 318], 'report no nki cs': [93, 272, 370], 'service notification number': [600, 905, 375],
    'customer id': [1386, 1533, 364], 'call attend date': [93, 262, 406], 'call close date': [942, 1130, 405], 'hospital lab name': [93, 292, 443],
    'address': [93, 192, 480], 'city': [95, 145, 517], 'state': [373, 440, 516], 'breakdown': [1416, 1533, 510], 'contact person': [93, 250, 550],
    'department': [715, 850, 557], 'p m s': [1413, 1481, 548], 'application': [1414, 1537, 585], 'tel mob no': [93, 231, 588], 'email id': [609, 704, 594],
    'warranty': [0, 588, 628], 'amc cmc rental demo': [0, 1084, 629], 'chargable call': [1257, 1411, 624], 'equipment status': [93, 281, 625],
    'amc cmc warranty period from': [95, 421, 662], 'expired on': [1074, 1197, 664], 'site voltage': [93, 271, 697], 'stabilizer ups': [1110, 1261, 698],
    'site condition': [95, 249, 735], 'site recommendation': [95, 330, 772], 'equipment name': [96, 276, 809], 'model': [736, 800, 809], 'serial no': [1059, 1175, 809],
    'problem reported': [99, 287, 847], 'problem observed': [97, 292, 884], 'action taken': [99, 240, 920], 'functionings status': [99, 747, 1030],
    'hb led on': [851, 955, 1063], 'hb led off': [852, 962, 1099], 'rinsing unit clean': [497, 654, 1064], 'normal startup': [101, 236, 1066], 'wbc l manometer': [1247, 1411, 1060],
    'wbc u manometer': [1247, 1412, 1097], 'strong cleaning': [498, 637, 1101], 'pump tube checked': [100, 278, 1102], 'rbc electrode': [853, 981, 1136],
    'normal cleaning': [498, 640, 1138], 'all tubes status': [101, 244, 1139], 'filters cleaning': [497, 634, 1175], 'display contrast': [100, 248, 1176], 'circuit check': [1250, 1378, 1208]
  },
  places: {
    complaintNo: [903, 1385, 377], attend: [262, 606, 410, 300], close: [1092, 1412, 409, 1132], hospital: [290, 1690, 447],
    address: [192, 1412, 483], city: [146, 386, 520], state: [436, 728, 520], pin: [768, 1180, 520], contact: [254, 728, 557],
    phone: [234, 612, 593], modelNo: [800, 1068, 812, 814], serialNo: [1172, 1690, 812, 1146]
  },
  boxes: { x: [454, 804, 1197], y: 616 }, stamp: { x: [250, 600], y: [354, 372, 390, 408], middle: 378, reach: 44 }
}, {
  words: {
    'nihon kohden india private limited': [624, 1316, -11], 'technical service report': [719, 1166, 30], 'form no cs 02 0': [834, 0, 68],
    'toll free number 1800 103 8182': [1203, 1734, 25], 'report no nki cs': [97, 0, 88], 'service notification number': [540, 0, 101], 'customer id': [1207, 1387, 102],
    'call attend date': [97, 0, 126], 'installation': [1496, 1700, 129], 'lab hospital name': [99, 360, 162], 'breakdown': [1496, 1685, 164], 'address': [97, 220, 198],
    'p m s': [1494, 1559, 200], 'city': [95, 0, 234], 'state': [543, 0, 248], 'pin': [1158, 1212, 245], 'application': [1493, 1685, 235], 'contact person': [96, 312, 272],
    'department': [1012, 1178, 282], 'tel mob no': [97, 275, 307], 'email id': [1010, 1124, 317], 'equipment status': [95, 391, 345], 'warranty': [573, 730, 353],
    'amc cmc rental demo': [920, 1254, 351], 'chargable call': [1417, 1674, 342], 'amc cmc warranty period from': [94, 606, 384], 'expired on': [1085, 1264, 386],
    'site voltage': [93, 0, 418], 'stabilizer ups': [1118, 1357, 420], 'site condition': [91, 334, 455], 'site recommendation': [90, 456, 492], 'equipment name': [94, 364, 528],
    'sr no': [1415, 1524, 525], 'model': [685, 800, 533], 'problem rported': [93, 397, 565], 'problem observed': [93, 408, 600], 'action taken': [97, 328, 635]
  },
  places: {
    complaintNo: [905, 1196, 100], attend: [384, 550, 133], close: [1012, 1214, 138], hospital: [358, 1480, 172], address: [225, 1480, 204], city: [160, 540, 240],
    state: [618, 1150, 248], pin: [1212, 1480, 246], contact: [312, 1005, 277], phone: [278, 1005, 311], modelNo: [802, 1400, 532], serialNo: [1526, 1745, 525]
  },
  boxes: { x: [530, 875, 1373], y: 336 }, stamp: { x: [300, 530], y: [86, 92], middle: 90, reach: 16 }
}];
const plain = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const WORDS = [...new Set(LAYOUTS.flatMap(l => Object.keys(l.words)))].map(k => ({ key: k, text: plain(k) }));

/** Edit distance between `label` and the best-fitting beginning of `text`. */
function startDistance(text, label) {
  let prev = Array.from({ length: label.length + 1 }, (_, i) => i), best = prev[label.length];
  for (let i = 1; i <= Math.min(text.length, label.length + 3); i++) {
    const row = [i];
    for (let j = 1; j <= label.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (text[i - 1] === label[j - 1] ? 0 : 1));
    prev = row;
    best = Math.min(best, row[label.length]);
  }
  return best;
}

function findLabel(text) {
  const t = plain(text);
  let best = null;
  for (const w of WORDS) {
    if (t.length < w.text.length - 2) continue;
    const d = startDistance(t, w.text) / w.text.length;
    if (d <= (w.text.length < 6 ? 0 : 0.25) && (!best || d < best.d || (d === best.d && w.text.length > best.w.text.length))) best = { w, d };
  }
  return best && { key: best.w.key, alone: Math.abs(t.length - best.w.text.length) <= 2 };
}

const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** Finds the form in the picture: a map from sheet units to picture pixels, or null. */
export async function findForm(models, img, boxes) {
  const seen = [];
  let capitals = 0;
  const wide = boxes.filter(b => b.w > b.h * 1.6).sort((a, b) => b.w / b.h - a.w / a.h).slice(0, 140);
  const look = async b => {
    // The left end is enough to recognise a printed word, and it keeps long lines cheap.
    const w = Math.round(48 * b.w / b.h), cut = Math.min(w, 620), c = b.c, part = cut / w;
    const end = (p, q) => [p[0] + (q[0] - p[0]) * part, p[1] + (q[1] - p[1]) * part];
    const rows = await readCrop(models.fast, sample(img, cut, 48, quad([c[0], end(c[0], c[1]), end(c[3], c[2]), c[3]], cut, 48)), cut);
    const text = readPlain(rows, models.fastChars).text, l = findLabel(text);
    if (!l) return;
    if (/^(call attend date|equipment|site|problem|action|breakdown|application|warranty|expired)/.test(l.key) && !/[a-z]{2}/.test(text.slice(0, l.key.length))) capitals++;
    seen.push({ key: l.key, left: mid(c[0], c[3]), right: l.alone && part === 1 ? mid(c[1], c[2]) : null, h: b.h });
  };
  const fit = () => LAYOUTS.map(layout => fitLayout(layout, seen, boxes)).sort((a, b) => b.hits - a.hits)[0];
  await Promise.all(wide.slice(0, 48).map(look));
  const first = fit();
  // Once the form is roughly found, only look where the top part of it has printed words.
  const words = first.hits > 13 && Object.values(first.layout.words).filter(w => w[2] < first.layout.places.modelNo[2] + 130);
  await Promise.all(wide.slice(48).filter(b => {
    if (!words) return true;
    const l = applyMap(first.back, ...mid(b.c[0], b.c[3])), r = applyMap(first.back, ...mid(b.c[1], b.c[2]));
    return words.some(w => Math.abs(w[2] - l[1]) < 24 && ((w[0] && Math.abs(w[0] - l[0]) < 60) || (!w[0] && Math.abs(w[1] - r[0]) < 60)));
  }).map(look));
  return Object.assign(fit(), { old: capitals >= 4 });
}

function fitLayout(layout, seen, boxes) {
  const hits = [];
  for (const s of seen) {
    const at = layout.words[s.key];
    if (!at) continue;
    if (at[0]) hits.push({ sheet: [at[0], at[2]], pic: s.left, h: s.h });
    if (at[1] && s.right) hits.push({ sheet: [at[1], at[2]], pic: s.right, h: s.h });
  }
  if (hits.length < 6) return { hits: hits.length };
  const from = hits.map(h => h.sheet), to = hits.map(h => h.pic);
  let best = [], seed = 7;
  const rand = n => (seed = (seed * 16807) % 2147483647) % n;
  const size = hits.map(h => h.h).sort((a, b) => a - b)[hits.length >> 1];
  const inside = (m, limit) => hits.map((h, i) => i).filter(i => { const p = applyMap(m, from[i][0], from[i][1]); return Math.hypot(p[0] - to[i][0], p[1] - to[i][1]) < limit; });
  for (let k = 0; k < 400; k++) {
    const pick = [rand(hits.length), rand(hits.length), rand(hits.length)];
    const m = fitMap(pick.map(i => from[i]), pick.map(i => to[i]), false);
    if (!m || Math.abs(m[0] * m[4] - m[1] * m[3]) < 1e-4 || m[0] * m[4] - m[1] * m[3] < 0) continue;
    const ok = inside(m, size * 1.2);
    if (ok.length > best.length) best = ok;
  }
  if (best.length < 6) return { hits: best.length };
  let map = null;
  for (let k = 0; k < 4; k++) {
    map = fitMap(best.map(i => from[i]), best.map(i => to[i]), best.length >= 12) || map;
    const next = inside(map, size * 0.9);
    if (next.length < 6) break;
    best = next;
  }
  // Paper bends. What is left over at the nearest printed words moves each field into place.
  const place = (x, y) => {
    const p = applyMap(map, x, y);
    let sx = 0, sy = 0, sw = 0.15;
    for (const i of best) {
      const dx = (from[i][0] - x) / 260, dy = (from[i][1] - y) / 45, w = Math.exp(-(dx * dx + dy * dy));
      const q = applyMap(map, from[i][0], from[i][1]);
      sw += w; sx += w * (to[i][0] - q[0]); sy += w * (to[i][1] - q[1]);
    }
    return [p[0] + sx / sw * 0.5, p[1] + sy / sw];
  };
  const back = fitMap(best.map(i => to[i]), best.map(i => from[i]), best.length >= 12), lines = [];
  for (const b of boxes) { const p = b.c.map(c => applyMap(back, c[0], c[1])); lines.push({ x0: (p[0][0] + p[3][0]) / 2, x1: (p[1][0] + p[2][0]) / 2, y0: (p[0][1] + p[1][1]) / 2, y1: (p[2][1] + p[3][1]) / 2 }); }
  return { map, back, place, lines, layout, hits: best.length };
}

/** The same picture turned by a quarter turn, `turns` times clockwise. */
export function turn(img, turns) {
  const { width: w, height: h } = img, from = new Uint32Array(img.data.buffer, img.data.byteOffset, w * h);
  const flip = turns % 2, W = flip ? h : w, H = flip ? w : h, to = new Uint32Array(w * h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    to[turns === 1 ? x * W + (h - 1 - y) : turns === 2 ? (h - 1 - y) * W + (w - 1 - x) : (w - 1 - x) * W + y] = from[i];
  }
  return { data: new Uint8ClampedArray(to.buffer), width: W, height: H };
}

/** Finds the form whichever way up the photo was taken. Returns the upright picture too. */
export async function locate(models, img) {
  let boxes = await findText(models.find, img, 1280), base = 0;
  const tall = boxes.filter(b => b.h > b.w * 1.5).length, flat = boxes.filter(b => b.w > b.h * 1.5).length;
  if (tall > flat) { img = turn(img, 1); base = 1; boxes = await findText(models.find, img, 1280); }
  let form = await findForm(models, img, boxes);
  if (!form.map || form.hits < 12) {
    const other = turn(img, 2), again = await findForm(models, other, await findText(models.find, other, 1280));
    if (again.map && again.hits > form.hits) { form = again; img = other; base += 2; }
  }
  return { img, form, turned: base };
}

// Image and model maths with no browser APIs, so the same code runs in the worker and in Node tests.

/** Solves A x = b by elimination. */
function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    if (Math.abs(A[p][i]) < 1e-12) return null;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      if (!f) continue;
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c];
    x[i] = s / A[i][i];
  }
  return x;
}

/** Least-squares map from points to points: 6 numbers (affine) or 8 (perspective). Coordinates are scaled by 1/1000. */
export function fitMap(from, to, perspective) {
  const n = perspective ? 8 : 6, A = Array.from({ length: n }, () => new Array(n).fill(0)), b = new Array(n).fill(0);
  const add = (row, v) => { for (let i = 0; i < n; i++) { if (!row[i]) continue; b[i] += row[i] * v; for (let j = 0; j < n; j++) A[i][j] += row[i] * row[j]; } };
  from.forEach((p, i) => {
    const x = p[0] / 1000, y = p[1] / 1000, u = to[i][0] / 1000, v = to[i][1] / 1000;
    add([x, y, 1, 0, 0, 0, -x * u, -y * u].slice(0, n), u);
    add([0, 0, 0, x, y, 1, -x * v, -y * v].slice(0, n), v);
  });
  const m = solve(A, b);
  return m && (perspective ? m : m.concat([0, 0]));
}

export function applyMap(m, x, y) {
  x /= 1000; y /= 1000;
  const w = m[6] * x + m[7] * y + 1;
  return [1000 * (m[0] * x + m[1] * y + m[2]) / w, 1000 * (m[3] * x + m[4] * y + m[5]) / w];
}

/** Reads a picture area into a w x h RGB float buffer. `at` maps output pixels to picture pixels. */
export function sample(img, w, h, at) {
  const out = new Float32Array(w * h * 3), d = img.data, W = img.width, H = img.height;
  const a = at(w / 2, h / 2), bx = at(w / 2 + 1, h / 2), by = at(w / 2, h / 2 + 1);
  const step = Math.max(Math.hypot(bx[0] - a[0], bx[1] - a[1]), Math.hypot(by[0] - a[0], by[1] - a[1]));
  const k = Math.max(1, Math.min(4, Math.round(step)));
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 3) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
      const p = at(x + (i + 0.5) / k, y + (j + 0.5) / k);
      const px = Math.min(W - 1.001, Math.max(0, p[0] - 0.5)), py = Math.min(H - 1.001, Math.max(0, p[1] - 0.5));
      const x0 = px | 0, y0 = py | 0, fx = px - x0, fy = py - y0, q = (y0 * W + x0) * 4, s = q + W * 4;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      r += d[q] * w00 + d[q + 4] * w10 + d[s] * w01 + d[s + 4] * w11;
      g += d[q + 1] * w00 + d[q + 5] * w10 + d[s + 1] * w01 + d[s + 5] * w11;
      b += d[q + 2] * w00 + d[q + 6] * w10 + d[s + 2] * w01 + d[s + 6] * w11;
    }
    out[o] = r / (k * k); out[o + 1] = g / (k * k); out[o + 2] = b / (k * k);
  }
  return out;
}

const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

/** Finds lines of text. Returns [{c: 4 corners from top left, w, h, score}] in picture pixels. */
export async function findText(det, img, side) {
  const scale = Math.min(1, side / Math.max(img.width, img.height));
  const w = Math.max(32, Math.round(img.width * scale / 32) * 32), h = Math.max(32, Math.round(img.height * scale / 32) * 32);
  const sx = img.width / w, sy = img.height / h, rgb = sample(img, w, h, (x, y) => [x * sx, y * sy]);
  const input = new Float32Array(3 * w * h);
  for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) input[c * w * h + i] = (rgb[i * 3 + 2 - c] / 255 - MEAN[c]) / STD[c];
  const map = await det(input, [1, 3, h, w]), seen = new Uint8Array(w * h), stack = [], boxes = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || map[start] < 0.2) continue;
    let sum = 0, n = 0;
    const left = new Map(), right = new Map();
    stack.push(start); seen[start] = 1;
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i / w) | 0;
      sum += map[i]; n++;
      if (!(left.get(y) <= x)) left.set(y, x);
      if (!(right.get(y) >= x)) right.set(y, x);
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j >= 0 && j < w * h && !seen[j] && map[j] >= 0.2) { seen[j] = 1; stack.push(j); }
      }
    }
    if (n < 12 || sum / n < 0.4) continue;
    const pts = [];
    left.forEach((x, y) => pts.push([x, y], [x, y + 1]));
    right.forEach((x, y) => pts.push([x + 1, y], [x + 1, y + 1]));
    const box = tightBox(pts);
    if (!box || Math.min(box.w, box.h) < 3) continue;
    const grow = box.w * box.h * 1.4 / (2 * (box.w + box.h));
    boxes.push(Object.assign(corners(box, grow, sx, sy), { score: sum / n }));
  }
  return boxes;
}

function hull(pts) {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = list => {
    const out = [];
    for (const p of list) {
      while (out.length > 1) {
        const a = out[out.length - 2], b = out[out.length - 1];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  };
  return half(pts).concat(half(pts.slice().reverse()));
}

/** Smallest rotated rectangle around the points, as centre, size and angle. */
function tightBox(pts) {
  const H = hull(pts);
  let best = null;
  for (let i = 0; i < H.length; i++) {
    const p = H[i], q = H[(i + 1) % H.length], a = Math.atan2(q[1] - p[1], q[0] - p[0]), c = Math.cos(a), s = Math.sin(a);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const t of H) {
      const x = t[0] * c + t[1] * s, y = t[1] * c - t[0] * s;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const area = (x1 - x0) * (y1 - y0);
    if (!best || area < best.area) best = { area, a, w: x1 - x0, h: y1 - y0, x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  }
  if (!best) return null;
  const c = Math.cos(best.a), s = Math.sin(best.a), box = { x: best.x * c - best.y * s, y: best.x * s + best.y * c, w: best.w, h: best.h, a: best.a };
  while (box.a > Math.PI / 4) { box.a -= Math.PI / 2; [box.w, box.h] = [box.h, box.w]; }
  while (box.a <= -Math.PI / 4) { box.a += Math.PI / 2; [box.w, box.h] = [box.h, box.w]; }
  return box;
}

function corners(b, grow, sx, sy) {
  const c = Math.cos(b.a), s = Math.sin(b.a), hw = b.w / 2 + grow, hh = b.h / 2 + grow;
  const p = (dx, dy) => [(b.x + dx * c - dy * s) * sx, (b.y + dx * s + dy * c) * sy];
  return { c: [p(-hw, -hh), p(hw, -hh), p(hw, hh), p(-hw, hh)], w: 2 * hw * sx, h: 2 * hh * sy };
}

/** Maps a w x h crop onto four corners of the picture. */
export function quad(c, w, h) {
  return (x, y) => {
    const u = x / w, v = y / h;
    return [0, 1].map(k => (c[0][k] * (1 - u) + c[1][k] * u) * (1 - v) + (c[3][k] * (1 - u) + c[2][k] * u) * v);
  };
}

/** Runs the letter model on a 48-high RGB crop. Returns log scores, one row per step. */
export async function readCrop(rec, rgb, w, size) {
  const full = Math.max(size || 0, w, 64), input = new Float32Array(3 * 48 * full);
  for (let y = 0; y < 48; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) input[(c * 48 + y) * full + x] = rgb[(y * w + x) * 3 + 2 - c] / 127.5 - 1;
  const { data, dims } = await rec(input, [1, 3, 48, full]), T = dims[1], C = dims[2], rows = [];
  for (let t = 0; t < T; t++) { const r = new Float32Array(C); for (let k = 0; k < C; k++) r[k] = Math.log(Math.max(1e-9, data[t * C + k])); rows.push(r); }
  return rows;
}

/** Plain reading: the best letter at every step. */
export function readPlain(rows, chars) {
  let text = '', last = 0, sum = 0, n = 0;
  for (const r of rows) {
    let k = 0;
    for (let i = 1; i < r.length; i++) if (r[i] > r[k]) k = i;
    if (k && k !== last) { text += chars[k]; sum += Math.exp(r[k]); n++; }
    last = k;
  }
  return { text: text.trim(), score: n ? sum / n : 0 };
}

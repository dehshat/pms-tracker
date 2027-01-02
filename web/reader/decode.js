// Reads a value knowing what it must look like, instead of taking the letter model's first guess.
const ALIKE = { 0: 'OoDQUu', 1: 'lIi|/\\!][)(jJ', 2: 'Zz', 3: '}E', 4: 'AHhYnyu', 5: 'Ss$', 6: 'Gb', 7: 'T>?F', 8: 'B&', 9: 'gqya' };
const EMPTY = ' .,-_:;\'"~`*=+^';

/** Turns letter scores into chances for the symbols in `groups` ({symbol: {letter: weight}}); column 0 is "nothing here". */
export function regroup(rows, chars, groups, empty = EMPTY) {
  const keys = Object.keys(groups), col = new Map(chars.map((c, i) => [c, i]));
  const picks = keys.map(k => Object.entries(groups[k]).filter(e => col.has(e[0])).map(e => [col.get(e[0]), e[1]]));
  const gaps = [...empty].filter(c => col.has(c)).map(c => col.get(c));
  return { keys, steps: rows.map(r => {
    const out = new Float64Array(keys.length + 1);
    let used = Math.exp(r[0]);
    gaps.forEach(i => { used += Math.exp(r[i]); });
    out[0] = used;
    picks.forEach((list, k) => { let s = 0; for (const [i, w] of list) { const p = Math.exp(r[i]); s += w * p; } out[k + 1] = s + 2e-4; used += s; });
    out[0] += Math.max(0, 1 - used) * 0.05 + 1e-4;
    out.rest = Math.max(out[0], 0.12);
    return out;
  }) };
}

export const DIGITS = Object.fromEntries(Object.keys(ALIKE).map(d => [d, Object.assign({ [d]: 1 }, ...[...ALIKE[d]].map(c => ({ [c]: 0.5 })))]));

/** Log chance that the strip shows exactly `text` (a list of symbols). */
export function score({ keys, steps, tail }, text) {
  const L = [...text].map(c => keys.indexOf(c) + 1), n = L.length * 2 + 1;
  let a = new Float64Array(n), log = 0;
  a[0] = steps[0][0]; if (n > 1) a[1] = steps[0][L[0]];
  for (let t = 0; t < steps.length; t++) {
    if (t) {
      const b = new Float64Array(n), p = steps[t];
      for (let s = 0; s < n; s++) {
        let v = a[s] + (s ? a[s - 1] : 0);
        if (s % 2 && s > 2 && L[s >> 1] !== L[(s >> 1) - 1]) v += a[s - 2];
        b[s] = v * (s % 2 ? p[L[s >> 1]] : tail && s === n - 1 ? p.rest : p[0]);
      }
      a = b;
    }
    let m = 0; for (const v of a) m += v;
    if (!m) return -1e9;
    log += Math.log(m); for (let s = 0; s < n; s++) a[s] /= m;
  }
  return log + Math.log((a[n - 1] + (n > 1 ? a[n - 2] : 0)) || 1e-300);
}

/** Best strings whose every beginning passes `may`. Returns up to `keep` strings. */
export function search({ keys, steps, tail }, may, keep = 12, width = 40, full = 0) {
  let beam = new Map([['', [1, 0]]]);
  for (const p of steps) {
    const next = new Map(), add = (k, b, e) => { const v = next.get(k); if (v) { v[0] += b; v[1] += e; } else next.set(k, [b, e]); };
    for (const [s, [b, e]] of beam) {
      const last = s[s.length - 1];
      add(s, (b + e) * (tail && full && s.length === full ? p.rest : p[0]), last === undefined ? 0 : e * p[keys.indexOf(last) + 1]);
      keys.forEach((c, i) => { const v = (c === last ? b : b + e) * p[i + 1]; if (v > 1e-30 && may(s + c)) add(s + c, 0, v); });
    }
    const top = [...next].sort((x, y) => y[1][0] + y[1][1] - x[1][0] - x[1][1]).slice(0, width), m = top.length ? top[0][1][0] + top[0][1][1] : 1;
    beam = new Map(top.map(([k, v]) => [k, [v[0] / m, v[1] / m]]));
  }
  return [...beam].sort((x, y) => y[1][0] + y[1][1] - x[1][0] - x[1][1]).slice(0, keep).map(x => x[0]);
}

/**
 * Ranks candidates over several readings of the same place. Each reading gives its own opinion, and a reading that
 * went wrong can only count against a candidate so far. Returns [{text, chance}] with chances adding up to 1.
 */
export function rank(grids, list, prior = () => 0) {
  const total = list.map(prior);
  for (const g of grids) {
    const s = list.map(t => score(g, t)), top = Math.max(...s), e = s.map(v => Math.exp((v - top) * 0.6)), sum = e.reduce((a, b) => a + b, 0) || 1;
    e.forEach((v, i) => { total[i] += (g.weight || 1) * Math.log(v / sum * 0.97 + 0.03 / list.length); });
  }
  const top = Math.max(...total), sum = total.reduce((a, v) => a + Math.exp(v - top), 0);
  return list.map((t, i) => ({ text: t, s: total[i], chance: Math.exp(total[i] - top) / sum })).sort((a, b) => b.s - a.s);
}

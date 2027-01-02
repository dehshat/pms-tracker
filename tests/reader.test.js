// The maths of the on-device reader, with invented readings. No real report is used here.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const load = name => import('../web/reader/' + name + '.js');
const chars = JSON.parse(fs.readFileSync(path.join(__dirname, '../web/reader/model-1/chars.json')));

/** Letter scores for a text, one letter per step with a gap after each. `{1: {4: 0.6, 9: 0.4}}` makes letter 1 doubtful. */
function rows(text, doubt = {}) {
  const row = chances => { const r = new Float32Array(chars.length).fill(Math.log(1e-6)); for (const [c, p] of Object.entries(chances)) r[c === 'gap' ? 0 : chars.indexOf(c)] = Math.log(p); return r; };
  return [...text].flatMap((c, i) => [row(doubt[i] || { [c]: 0.98 }), row({ gap: 0.99 })]);
}

test('a number is read through look-alike letters', async () => {
  const { regroup, DIGITS, search } = await load('decode');
  const found = search(regroup(rows('98Z5O1IS7B'), chars, DIGITS), s => s.length <= 10);
  assert.equal(found[0], '9825011578');
});

test('several looks at one number settle a doubtful digit', async () => {
  const { regroup, DIGITS, rank } = await load('decode');
  const look = d => regroup(rows('5029', { 3: d }), chars, DIGITS);
  const best = rank([look({ 4: 0.7, 9: 0.3 }), look({ 4: 0.8, 9: 0.2 }), look({ 4: 0.3, 9: 0.7 })], ['5024', '5029']);
  assert.equal(best[0].text, '5024');
  assert.ok(best[0].chance < 0.95, 'stays unsure');
});

test('the form map survives a turned and tilted photo', async () => {
  const { fitMap, applyMap } = await load('vision');
  const real = [0.1, -0.9, 1.4, 1.1, 0.05, 0.2, 0.04, -0.03], from = [];
  for (let x = 0; x <= 1600; x += 400) for (let y = 200; y <= 1200; y += 250) from.push([x, y]);
  const map = fitMap(from, from.map(p => applyMap(real, ...p)), true), [x, y] = applyMap(map, 777, 888), want = applyMap(real, 777, 888);
  assert.ok(Math.hypot(x - want[0], y - want[1]) < 0.01);
});

test('turning a picture four times gives it back', async () => {
  const { turn } = await load('form');
  const img = { data: new Uint8ClampedArray(Array.from({ length: 24 }, (_, i) => i)), width: 3, height: 2 };
  assert.deepEqual([...turn(turn(img, 1), 3).data], [...img.data]);
  assert.deepEqual([...turn(turn(img, 2), 2).data], [...img.data]);
  assert.equal(turn(img, 1).width, 2);
});

const test = require('node:test'); const assert = require('node:assert');
const { HerdCounter } = require('../tracker.js'); const { decode } = require('../detector.js');

test('conta cada animal uma única vez, sem linha', () => {
  const hc = new HerdCounter({ minHits: 3, maxMiss: 2000 });
  for (let f = 0; f < 20; f++) hc.update([{ x: 0.1 + f * 0.01, y: 0.5, w: 0.2, h: 0.15, score: .9 }, { x: 0.6, y: 0.5 - f * 0.005, w: 0.2, h: 0.15, score: .9 }], f * 300);
  assert.strictEqual(hc.count, 2);
});
test('animal escondido por 1 s volta com o mesmo número', () => {
  const hc = new HerdCounter({ minHits: 3, maxMiss: 2000 });
  const d = (x) => [{ x, y: 0.5, w: 0.2, h: 0.2, score: .9 }];
  for (let f = 0; f < 6; f++) hc.update(d(0.1 + f * 0.02), f * 300);
  hc.update([], 1800); hc.update([], 2100); hc.update([], 2400);
  for (let f = 9; f < 14; f++) hc.update(d(0.1 + f * 0.02), f * 300);
  assert.strictEqual(hc.count, 1);
});
test('detecção solta (1-2 quadros) não conta', () => {
  const hc = new HerdCounter({ minHits: 3 });
  hc.update([{ x: .1, y: .1, w: .1, h: .1, score: .5 }], 0); hc.update([{ x: .1, y: .1, w: .1, h: .1, score: .5 }], 300);
  assert.strictEqual(hc.count, 0);
});
test('decode: pessoa nunca vira animal e vaca é detectada', () => {
  const N = 8400, out = new Float32Array(84 * N);
  const put = (i, cx, cy, w, h, cls, sc) => { out[i] = cx; out[N + i] = cy; out[2 * N + i] = w; out[3 * N + i] = h; out[(4 + cls) * N + i] = sc; };
  put(0, 200, 300, 100, 80, 19, 0.9);    // vaca
  put(1, 400, 300, 40, 120, 0, 0.9);     // pessoa
  put(2, 400, 300, 40, 120, 19, 0.5);    // "vaca" falsa na mesma caixa da pessoa
  const r = decode(out, 1, 640, 640);
  assert.strictEqual(r.animals.length, 1); assert.strictEqual(r.people.length, 1);
});

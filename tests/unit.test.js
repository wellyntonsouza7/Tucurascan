const test = require('node:test'); const assert = require('node:assert');
const { HerdCounter } = require('../tracker.js'); const { decodeYolox, mergeDetections, joinTiles } = require('../decode.js'); const { classify } = require('../classify.js');

test('conta cada animal uma única vez, sem linha', () => {
  const hc = new HerdCounter({ minHits: 3, memory: 25000 });
  for (let f = 0; f < 20; f++) hc.update([{ x: 0.1 + f * 0.01, y: 0.5, w: 0.2, h: 0.15, score: .9 }, { x: 0.6, y: 0.5 - f * 0.005, w: 0.2, h: 0.15, score: .9 }], f * 300);
  assert.strictEqual(hc.count, 2);
});
test('animal escondido por 1 s volta com o mesmo número', () => {
  const hc = new HerdCounter({ minHits: 3, memory: 25000 });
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
test('modelo: pessoa nunca vira animal e boi é detectado no lugar certo', () => {
  const S = 416, out = new Float32Array(85 * 3549);
  const put = (i, cls, sc) => { const p = i * 85; out[p] = .5; out[p + 1] = .5; out[p + 2] = Math.log(5); out[p + 3] = Math.log(4); out[p + 4] = 1; out[p + 5 + cls] = sc; };
  put(52 * 10 + 20, 19, .9); put(52 * 30 + 5, 0, .9);
  const r = mergeDetections(decodeYolox(out, S, 1, 0, 0));
  assert.strictEqual(r.animals.length, 1); assert.strictEqual(r.people.length, 1);
  assert.deepStrictEqual(r.animals[0].box.map(Math.round), [144, 68, 184, 100]);
});
test('caixa de animal em cima de uma pessoa não conta', () => {
  const hc = new HerdCounter(), b = { x: .4, y: .4, w: .1, h: .2 };
  for (let f = 0; f < 10; f++) hc.update([{ ...b, score: .8 }], f * 200, undefined, 1, [b]);
  assert.strictEqual(hc.count, 0);
});
test('bezerro é sugerido pelo tamanho; pouco dado fica como adulto', () => {
  const cls = [0, 0, 0, 0, 5, 0, 0, 0, 0], mk = (h, n = 8) => ({ cls, samples: Array(n).fill([.6, h]), rgb: [150, 140, 130] });
  const r = classify([mk(.2), mk(.21), mk(.19), mk(.2), mk(.2), mk(.12), mk(.1, 1)]);
  assert.deepStrictEqual(r.map(x => x.size), ['adulto', 'adulto', 'adulto', 'adulto', 'adulto', 'bezerro', 'adulto']); assert.ok(r.every(x => x.species === 'bovino'));
});
test('celular deitado: animal na emenda dos recortes vira um só', () => {
  const d = (...box) => ({ box, score: .8, cls: [] });
  assert.strictEqual(joinTiles([d(300, 100, 718, 300)], [d(562, 105, 900, 300)], 560, 720).length, 1);   // cortado nos dois
  assert.strictEqual(joinTiles([d(600, 100, 718, 300)], [d(600, 100, 800, 300)], 560, 720).length, 1);   // cortado em um
  assert.strictEqual(joinTiles([d(100, 100, 250, 300)], [d(900, 100, 1100, 300)], 560, 720).length, 2);  // dois animais
});
test('consenso: quadros perdidos não mudam o total', () => {
  const { consensus } = require('../consensus.js'), log = drop => Array.from({ length: 60 }, (_, f) => ({ t: f * 200, shift: { dx: 0, dy: 0 }, aspect: 1, people: [], dets: [0, 1, 2, 3].map(k => ({ x: .05 + k * .24, y: .3 + f * .004, w: .15, h: .12, score: .8 })) })).filter((_, f) => f % 7 !== drop);
  for (const d of [-1, 0, 3, 5]) { const c = consensus(HerdCounter, log(d)); assert.strictEqual(c.count, 4); assert.strictEqual(c.counter.all.length, 4); }
});
test('pessoa que a IA perde de vista por 1 s não vira animal', () => {
  const hc = new HerdCounter(), b = { x: .4, y: .4, w: .08, h: .2 };
  for (let f = 0; f < 30; f++) hc.update([{ ...b, score: .8 }], f * 200, undefined, 1, f % 5 ? [] : [b]);
  assert.strictEqual(hc.count, 0);
});
test('pedaço de animal e aparição sem clareza não contam', () => {
  const hc = new HerdCounter(), boi = k => ({ x: .02 + k * .16, y: .3, w: .13, h: .1, score: .85 });
  for (let f = 0; f < 15; f++) hc.update([0, 1, 2, 3, 4, 5].map(boi).slice(0, 6), f * 200);
  assert.strictEqual(hc.count, 6);
  for (let f = 15; f < 30; f++) hc.update([...[0, 1, 2, 3, 4, 5].map(boi), { x: .3, y: .6, w: .05, h: .03, score: .9 }, { x: .6, y: .6, w: .13, h: .1, score: .5 }], f * 200);
  assert.strictEqual(hc.count, 6);
});
test('lombo com os pés tampados pelo bolo não conta; solto, conta', () => {
  const run = foot => { const hc = new HerdCounter(); for (let f = 0; f < 30; f++) hc.update([{ x: .3, y: .5, w: .2, h: .15, score: .85, rgb: [200, 200, 200] }, { x: .31, y: foot, w: .17, h: .12, score: .8, rgb: [90, 60, 40] }], f * 200); return hc.count; };
  assert.strictEqual(run(.42), 1);
  assert.strictEqual(run(.2), 2);
});

const Learn = require('../learn.js');
test('aprendizado: conta confirmada move no máximo um nível por vez e ignora diferença pequena', () => {
  const l = (want, counts, mode = 'file') => ({ mode, want, counts });
  assert.strictEqual(Learn.level([], 'file'), 0);
  assert.strictEqual(Learn.level([l(38, [34, 35, 39, 41, 43])], 'file'), 0);     // errou 1: não mexe
  assert.strictEqual(Learn.level([l(34, [34, 35, 39, 41, 43])], 'file'), -1);     // uma conta: um nível só
  assert.strictEqual(Learn.level([l(34, [34, 36, 39, 41, 43]), l(33, [33, 36, 39, 41, 43])], 'file'), -2);
  assert.strictEqual(Learn.level([l(43, [34, 35, 39, 41, 43])], 'live'), 0);      // vídeo não ensina o ao vivo
});
test('aprendizado: respostas mudam quais fotos são apontadas, e ensinar de novo não duplica', () => {
  let m = Learn.empty(); const par = [.4, 1, .85, 1], um = [0, 1, .85, 1], p = f => Learn.suspect(f, Learn.model(m)).dois;
  assert.ok(p(par) > .5 && p(um) < .2); const antes = p(par);
  const t = { id: 'x', mode: 'file', want: 10, counts: [8, 9, 10, 11, 12], samples: Array(12).fill({ f: par, a: 'um' }) };
  m = Learn.teach(m, t); m = Learn.teach(m, t);
  assert.strictEqual(m.lots.length, 1); assert.strictEqual(m.samples.length, 12); assert.ok(p(par) < antes - .2);
});

test('etiqueta: quem some e reaparece não soma nem mostra o número de novo', () => {
  const hc = new HerdCounter(), b = { x: .4, y: .4, w: .2, h: .15, score: .9, rgb: [200, 200, 200] }; let now = 0;
  for (let f = 0; f < 10; f++, now += 200) hc.update([b], now); assert.ok(hc.visible[0].counted && !hc.visible[0].back);
  for (let f = 0; f < 10; f++, now += 200) hc.update([], now);
  for (let f = 0; f < 5; f++, now += 200) hc.update([{ ...b, x: .45 }], now);
  assert.strictEqual(hc.count, 1); assert.strictEqual(hc.visible[0].back, true);
});
test('foto: bezerro que a IA perdeu naquele instante, mas já contado, aparece com o número dele', () => {
  const vaca = { x: .3, y: .3, w: .3, h: .3, score: .9 }, bez = x => ({ x, y: .42, w: .12, h: .17, score: .8 }), solto = { x: .42, y: .42, w: .12, h: .17, score: .2 };
  const f = (t, dets) => ({ t, shift: { dx: 0, dy: 0 }, aspect: 1, dets }), log = [f(0, [{ ...vaca }, bez(.32)]), f(200, [{ ...vaca }, solto]), f(400, [{ ...vaca }, bez(.52)])];
  const A = { id: 1, dets: log.map(l => l.dets[0]), countedAt: 0, score: .9 }, B = { id: 2, dets: [log[0].dets[1], log[2].dets[1]], countedAt: 0, score: .8 }, W = Learn.whereabouts([A, B], log);
  const m = Learn.marks(A, log[1].dets[0], { x: .25, y: .25, w: .4, h: .4 }, [A, B], W);
  assert.deepStrictEqual(m.map(x => x[0]), [1, 2]); assert.ok(Math.abs(m[1][1] - .425) < .01);
  assert.strictEqual(Learn.features([A, B], log, [], W)[0][0], 0);      // a caixa solta é o bezerro 2: não há dúvida
  assert.ok(Learn.features([A], log, [])[0][0] > 0);                    // sem o 2 contado, há
});

const Bicho = require('../species.js');
const op = o => Bicho.NAMES.map(n => o[n] ?? .02);
test('bicho: carneiro que o detector chama de vaca sai como carneiro, e o lote ajuda no duvidoso', () => {
  const P = [op({ ovino: .8 }), op({ ovino: .7, caprino: .2 }), op({ ovino: .6, bovino: .3 }), op({ ovino: .38, caprino: .42 }), null];
  const R = Bicho.decide(P, [false, false, false, false, false]); assert.deepStrictEqual(R.slice(0, 4).map(r => r.species), Array(4).fill('ovino')); assert.strictEqual(R[4], null);
});
test('bicho: lote misturado não vira tudo igual', () => {
  const R = Bicho.decide([op({ bovino: .9 }), op({ bovino: .9 }), op({ equino: .9 })], [false, false, false]); assert.deepStrictEqual(R.map(r => r.species), ['bovino', 'bovino', 'equino']);
});
test('bicho: galo, galinha e pintinho; na dúvida fica sem marcar', () => {
  const R = Bicho.decide([op({ galo: .9 }), op({ galinha: .8 }), op({ pinto: .8 }), op({ galo: .4, galinha: .42 })], [true, true, true, true]); assert.deepStrictEqual(R.map(r => r.cat), ['galo', 'galinha', 'pinto', null]);
});
test('bicho: a escolha da pessoa manda', () => { assert.strictEqual(Bicho.decide([op({ bovino: .9 })], [false], 'ovino')[0].species, 'ovino'); });

test('filhote: foto e tamanho juntos; vaca pequena no bolo não vira bezerro', () => {
  const k = { species: 'bovino', size: 'bezerro', known: true };
  assert.strictEqual(Bicho.young({ ...k, ratio: .81 }, .52), 'bezerro'); assert.strictEqual(Bicho.young({ ...k, ratio: .75 }, .27), 'adulto'); assert.strictEqual(Bicho.young({ ...k, ratio: 1 }, .6), 'adulto');
  assert.strictEqual(Bicho.young({ ...k, species: 'ovino', ratio: 1, known: false }, .95), 'filhote'); assert.strictEqual(Bicho.young({ ...k, ratio: .5 }, null), 'bezerro');
});

const { Camera } = require('../camera.js');
test('câmera: giro rápido e volta terminam no mesmo lugar; animais não são contados de novo', () => {
  const W = 72, H = 128, PW = 300, wall = new Float32Array(PW * H); let s = 9; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
  for (let k = 0; k < 260; k++) { const x = rnd() * PW | 0, y = rnd() * H | 0, w = 4 + rnd() * 22 | 0, h = 4 + rnd() * 22 | 0, v = rnd() * 200; for (let j = y; j < Math.min(H, y + h); j++) for (let i = x; i < Math.min(PW, x + w); i++) wall[j * PW + i] = v; }
  const shot = x0 => { const g = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) g[y * W + x] = wall[y * PW + x + x0]; return g; };
  const herd = [[20, 60], [45, 70], [150, 62]], path = [...Array(12).fill(0), 25, 60, 100, ...Array(12).fill(120), 90, 50, 20, ...Array(15).fill(0), 30, 70, 110, ...Array(10).fill(120), 80, 40, ...Array(15).fill(0)];
  const cam = new Camera(), hc = new HerdCounter();
  path.forEach((x0, i) => { const dets = herd.map(([x, y]) => ({ x: (x - x0) / W, y: y / H, w: 16 / W, h: 12 / H, score: .9, rgb: [200, 200, 200], cls: [0, 0, 0, 0, .9, 0, 0, 0, 0, 0] })).filter(d => d.x > 0 && d.x + d.w < 1); hc.update(dets, i * 200, cam.step(shot(x0), W, H, i * 200), H / W, []); });
  assert.ok(Math.abs(cam.x) < .05, 'posição ' + cam.x); assert.strictEqual(hc.count, 3);
});

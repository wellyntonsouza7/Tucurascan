/* IA em segundo plano: detecta, rastreia, conta e fotografa cada animal, sem travar a tela.
   Modelo: YOLOX-tiny (Apache-2.0), no próprio aparelho. Nada é enviado para fora. */
importScripts('vendor/ort/ort.wasm.min.js', 'tracker.js', 'classify.js', 'decode.js', 'consensus.js', 'learn.js', 'species.js');

const S = 416, STEP_FULL = 25;
let session, input, counter, prevGray, band, sinceSeen, frames, msAvg = 0, chain = Promise.resolve();
const net = new OffscreenCanvas(S, S), nx = net.getContext('2d', { willReadFrequently: true });
const small = new OffscreenCanvas(8, 8), sx = small.getContext('2d', { willReadFrequently: true });
const buf = new Float32Array(3 * S * S);
let stats, sid = 0, target = 'auto', sawBig = false, tuned = {}, soloMs = 0, twoTiles = true;   // twoTiles: decidido uma vez por contagem, para não mudar de método no meio
const kind = d => species(d.cls || null);
/** Que animal entra na conta. Se a pessoa escolheu o bicho, vale a escolha dela (o detector chama ovelha de vaca).  No automático valem gado, cavalo, carneiro e aves; cão e gato nunca.
    Ave no meio do gado (garça, por exemplo) não conta no automático. */
const makeOpts = () => { let big = false; return { ...tuned, accept: t => { const k = kind(t); if (k === 'cao' || k === 'gato') return false; if (target !== 'auto') return (k === 'ave') === (target === 'ave'); if (k === 'ave') return !big; sawBig = big = true; return true; } }; };
let log = [];

function reset() {
  views = new Map(); counter = new HerdCounter({ ...makeOpts(), keep: true }); sawBig = false; log = []; prevGray = null; band = null; sinceSeen = 0; frames = 0; 
  stats = { n: 0, lum: 0, move: 0, crowd: 0, tiny: 0, withAnimals: 0 };
}

async function create(bytes, threads) {
  ort.env.wasm.wasmPaths = new URL('vendor/ort/', self.location.href).href;
  ort.env.wasm.numThreads = threads;
  return ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
}
async function init() {
  const res = await fetch('models/yolox-tiny.onnx'); if (!res.ok) throw new Error('Não consegui baixar a IA. Verifique a internet.');
  const total = 10.2e6, rd = res.body.getReader(), parts = []; let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; postMessage({ type: 'progress', p: Math.min(0.85, got / total * 0.85) }); }
  const bytes = new Uint8Array(got); let o = 0; for (const p of parts) { bytes.set(p, o); o += p.length; }
  const threads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
  session = await create(bytes, threads);
  input = session.inputNames[0];
  await infer(); const t = performance.now(); await infer(); soloMs = msAvg = performance.now() - t;
  reset(); postMessage({ type: 'ready', threads, ms: Math.round(msAvg) });
  // o modelo que diz qual bicho é baixa por fora; só entra na fila quando já chegou
  kindBytes = fetch('models/bichos.onnx').then(r => { if (!r.ok) throw new Error('bichos ' + r.status); return r.arrayBuffer(); }).catch(e => { console.warn(e); return null; });
  kindBytes.then(b => { if (b) chain = chain.then(() => openKind(b, threads)).catch(e => console.warn(e)); });
}
let kinder = null, kindBytes = null, views = new Map();
async function openKind(b, threads = ort.env.wasm.numThreads) { if (!kinder && b) kinder = await create(b, threads); }
const kc = new OffscreenCanvas(224, 224), kx = kc.getContext('2d', { willReadFrequently: true });
/** Opinião do classificador sobre a foto de um animal: probabilidade de cada bicho. */
async function look(blob) {
  const im = await createImageBitmap(blob); kx.imageSmoothingQuality = 'high'; kx.drawImage(im, 0, 0, 224, 224); im.close();
  const d = kx.getImageData(0, 0, 224, 224).data, P = 224 * 224, x = new Float32Array(3 * P), M = [.485, .456, .406], D = [.229, .224, .225];
  for (let i = 0; i < P; i++) for (let c = 0; c < 3; c++) x[c * P + i] = (d[i * 4 + c] / 255 - M[c]) / D[c];
  const r = await kinder.run({ [kinder.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, 224, 224]) }); return Array.from(r[kinder.outputNames[0]].data);
}
async function judge(d) { if (!views.has(d)) views.set(d, await look(d.pic.blob)); return views.get(d); }
/** Durante a contagem: olha um animal novo por quadro, só para já dizer na tela que bicho é. */
async function glance() {
  if (!kinder || views.size > 12) return null; const t = counter.all.find(t => !t.seen && t.dets.some(d => d.pic)); if (!t) return null;
  t.seen = Bicho.merge([await judge(t.dets.findLast(d => d.pic))]); const T = counter.all.filter(t => t.seen), R = Bicho.decide(T.map(t => t.seen), T.map(t => kind(t) === 'ave'), target), n = {}; for (const r of R) n[r.species] = (n[r.species] || 0) + 1;
  return Object.keys(n).sort((a, b) => n[b] - n[a])[0];
}
async function whatKinds(T) {
  if (!kinder && kindBytes && T.length) {   // contagem acabou antes de o modelo chegar: espera um pouco; se não vier, fica o palpite do detector
    postMessage({ type: 'closing', sid, wait: true }); try { await openKind(await Promise.race([kindBytes, new Promise(r => setTimeout(r, 40000))])); } catch (e) { console.warn(e); }
  }
  const per = T.length <= 15 ? 3 : T.length <= 60 ? 2 : 1, P = [], Y = [];
  for (const [i, t] of T.entries()) { const S = kinder ? t.dets.filter(d => d.pic).sort((a, b) => b.pic.q - a.pic.q).slice(0, per) : [], v = []; for (const d of S) v.push(await judge(d)); P.push(Bicho.merge(v)); Y.push(v.length ? v.reduce((s, p) => s + p[7], 0) / v.length : null); if (T.length > 5) postMessage({ type: 'closing', sid, p: (i + 1) / T.length }); }
  const bird = T.map(t => kind(t) === 'ave'); return { P, Y, R: Bicho.decide(P, bird, target).map((r, i) => r || { species: kind(T[i]), cat: null }) };
}
async function infer() {
  const r = await session.run({ [input]: new ort.Tensor('float32', buf, [1, 3, S, S]) });
  return r[session.outputNames[0]].data;
}
async function detectTile(bmp, x, y, side) {
  const W = bmp.width, H = bmp.height, k = S / side, w = Math.min(side, W - x), h = Math.min(side, H - y);
  nx.fillStyle = 'rgb(114,114,114)'; nx.fillRect(0, 0, S, S); nx.drawImage(bmp, x, y, w, h, 0, 0, w * k, h * k);
  const d = nx.getImageData(0, 0, S, S).data, P = S * S;
  for (let i = 0, j = 0; i < P; i++, j += 4) { buf[i] = d[j + 2]; buf[P + i] = d[j + 1]; buf[2 * P + i] = d[j]; }   // BGR 0..255
  return decodeYolox(await infer(), S, k, x, y);
}
/** Zoom automático: recortes quadrados onde está o gado, em vez da imagem inteira reduzida. */
async function detect(bmp) {
  const W = bmp.width, H = bmp.height, short = Math.min(W, H), long = Math.max(W, H); let raw = [];
  const full = () => detectTile(bmp, 0, 0, long);
  if (long / short < 1.2) raw = await full();
  else if (H > W) {
    if (band === null || frames % STEP_FULL === 0) { const f = await full(); const c = center(f); if (c !== null) band = c; }
    const y = Math.max(0, Math.min(H - W, Math.round((band ?? H / 2) - W / 2))); raw = await detectTile(bmp, 0, y, W);
    const c = center(raw); if (c !== null) { band = band === null ? c : band * 0.8 + c * 0.2; sinceSeen = 0; } else if (++sinceSeen > 8) { band = null; sinceSeen = 0; }
  } else if (twoTiles) raw = joinTiles(await detectTile(bmp, 0, 0, H), await detectTile(bmp, W - H, 0, H), W - H, H);
  else raw = await full();
  return mergeDetections(raw);
}
const center = d => { let s = 0, w = 0; for (const a of d) if (!a.person && a.score > 0.25) { s += (a.box[1] + a.box[3]) / 2 * a.score; w += a.score; } return w ? s / w : null; };

/** Cor do dorso, ignorando grama. */
function coatRGB(data, sw, sh, d) {
  const x0 = Math.max(0, (d.x + d.w * .3) * sw | 0), x1 = Math.min(sw, Math.ceil((d.x + d.w * .75) * sw)), y0 = Math.max(0, (d.y + d.h * .18) * sh | 0), y1 = Math.min(sh, Math.ceil((d.y + d.h * .5) * sh));
  const px = []; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const j = (y * sw + x) * 4, r = data[j], g = data[j + 1], b = data[j + 2]; if (!(g > r + 6 && g > b + 25)) px.push([r + g + b, r, g, b]); }
  if (px.length < 4) return null;
  px.sort((a, b) => a[0] - b[0]); const m = px[Math.floor(px.length * .55)][0]; let n = 0, s = [0, 0, 0];
  for (const p of px) if (Math.abs(p[0] - m) <= 60) { n++; s[0] += p[1]; s[1] += p[2]; s[2] += p[3]; }
  return s.map(v => v / n);
}
/** Foto do animal, presa à detecção: qualquer rodada do consenso que use esta detecção acha a foto. */
async function snap(bmp, t, now) {
  const d = t.src, q = d.score * (t.cut ? .5 : 1) * Math.min(1, d.w / d.h) * Math.sqrt(d.h), p = t.pic;
  if (p && !(now - p.at > 1200 || q > p.q * 1.15) || p && p.n >= 14) return;
  t.pic = { at: now, q: Math.max(q, p?.q || 0), n: (p?.n || 0) + 1 };
  const W = bmp.width, H = bmp.height, cx = (d.x + d.w / 2) * W, cy = (d.y + d.h / 2) * H, side = Math.min(W, H, Math.max(d.w * W, d.h * H) * 1.18);
  const x = Math.max(0, Math.min(W - side, cx - side / 2)), y = Math.max(0, Math.min(H - side, cy - side / 2));
  const c = new OffscreenCanvas(320, 320), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, x, y, side, side, 0, 0, 320, 320);
  d.pic = { q, crop: { x: x / W, y: y / H, w: side / W, h: side / H }, blob: await c.convertToBlob({ type: 'image/jpeg', quality: .78 }) };
}
/** Só números (posição, cor média e nota de cada detecção), para descobrir por que uma conta saiu errada. */
const r4 = v => Math.round(v * 1e4) / 1e4;
const diag = live => ({ live, ms: Math.round(msAvg), threads: ort.env.wasm.numThreads, frames: log.map(f => ({ t: Math.round(f.t), a: r4(f.aspect), s: [r4(f.shift.dx), r4(f.shift.dy)], lum: Math.round(f.lum), wh: f.wh,
  p: f.people.map(d => [d.x, d.y, d.w, d.h, d.score].map(r4)), d: f.dets.map(d => [...[d.x, d.y, d.w, d.h, d.score].map(r4), (d.rgb || []).map(Math.round), d.cls.map(v => Math.round(v * 100) / 100)]) })) });
/** Melhor foto; se há suspeita de dois animais juntos, a melhor entre os instantes da suspeita. */
const bestPic = t => { let b = null; const P = (t.pairs || []).filter(d => d.pic); for (const d of P.length && t.pairs.length > 2 ? P : t.dets || []) if (d.pic && (!b || d.pic.q > b.pic.q)) b = d; return b; };

const mid = new OffscreenCanvas(8, 8), mx = mid.getContext('2d');
async function frame({ bmp: photo, t }) {
  // a foto sai do quadro grande; a detecção usa sempre lado menor de 720, como foi calibrada
  let bmp = photo; const k = 720 / Math.min(photo.width, photo.height);
  if (k < .99) { mid.width = Math.round(photo.width * k); mid.height = Math.round(photo.height * k); mx.drawImage(photo, 0, 0, mid.width, mid.height); bmp = mid; }
  const t0 = performance.now(), W = bmp.width, H = bmp.height, aspect = H / W;
  // movimento da câmera + brilho, numa miniatura
  const gw = 72, gh = Math.max(24, Math.round(72 * aspect)); small.width = gw; small.height = gh; sx.drawImage(bmp, 0, 0, gw, gh);
  const gd = sx.getImageData(0, 0, gw, gh).data, gray = new Uint8Array(gw * gh); let lum = 0;
  for (let i = 0; i < gray.length; i++) { gray[i] = gd[i * 4] * .3 + gd[i * 4 + 1] * .59 + gd[i * 4 + 2] * .11; lum += gray[i]; }
  const shift = prevGray && prevGray.length === gray.length ? estimateShift(prevGray, gray, gw, gh) : { dx: 0, dy: 0 }; prevGray = gray;
  const { animals, people } = await detect(bmp);
  const norm = a => ({ x: a.box[0] / W, y: a.box[1] / H, w: (a.box[2] - a.box[0]) / W, h: (a.box[3] - a.box[1]) / H, score: a.score, cls: a.cls });
  const dets = animals.map(norm).filter(d => target === 'ave' ? kind(d) === 'ave' : target === 'auto' ? !(sawBig && kind(d) === 'ave') : kind(d) !== 'ave'), ppl = people.map(norm);
  const sw = 360, sh = Math.round(360 * aspect); small.width = sw; small.height = sh; sx.drawImage(bmp, 0, 0, sw, sh);
  const sd = sx.getImageData(0, 0, sw, sh).data; for (const d of dets) if (d.score >= .15) d.rgb = coatRGB(sd, sw, sh, d);
  log.push({ t, dets, people: ppl, shift, aspect, lum: lum / gray.length, wh: [photo.width, photo.height] });
  const added = counter.update(dets, t, shift, aspect, ppl); frames++;
  const vis = counter.visible; await Promise.all(vis.filter(v => v.hits > 1).map(v => snap(photo, v, t)));
  // sinais de qualidade da filmagem
  const strong = dets.filter(d => d.score > .4); stats.n++; stats.lum += lum / gray.length; stats.move += Math.hypot(shift.dx, shift.dy);
  if (strong.length) { stats.withAnimals++; let ov = 0; for (const a of strong) if (strong.some(b => b !== a && iou(a, b) > .12)) ov++; stats.crowd += ov / strong.length; stats.tiny += strong.filter(a => Math.max(a.w * W, a.h * H) < Math.min(W, H) * .07).length / strong.length; }
  photo.close(); const say = await glance(), ms = performance.now() - t0; msAvg = msAvg * .9 + ms * .1;
  postMessage({ type: 'result', sid, t, ms, say, count: counter.count, doubtful: counter.doubtful, peak: counter.peak, inFrame: strong.length,
    added: added.map(a => a.id), people: ppl, lum: lum / gray.length, move: Math.hypot(shift.dx, shift.dy),
    tracks: vis.map(v => ({ key: v.tmp, id: v.id, counted: v.counted, back: !!v.back, x: v.src.x, y: v.src.y, w: v.src.w, h: v.src.h, vx: v.vx, vy: v.vy / aspect })) });
}

async function finish() {
  const live = counter.count; let low = counter.count, high = counter.count;
  if (log.length > 5) { const c = consensus(HerdCounter, log, makeOpts, log.length > 3000 ? 9 : 25); low = Math.min(live, c.low); high = Math.max(live, c.high); }   // o total é o que apareceu na tela; as outras rodadas só dizem a margem
  const T = counter.all.slice().sort((a, b) => a.id - b.id), seen = await whatKinds(T), kinds = classify(T, seen.R).map((k, i) => ({ ...k, size: Bicho.young(k, seen.Y[i]) })), where = Learn.whereabouts(T, log), feats = Learn.features(T, log, kinds, where), best = T.map(bestPic);
  const n = Math.max(1, stats.n), wa = Math.max(1, stats.withAnimals);
  postMessage({ type: 'done', sid, count: counter.count, low, high, diag: { ...diag(live), bichos: seen.P.map((p, i) => ({ n: T[i].id, vale: seen.R[i], filhote: seen.Y[i] == null ? null : Math.round(seen.Y[i] * 100), p: p && Object.fromEntries(Bicho.NAMES.map((n, j) => [n, Math.round(p[j] * 100)])) })) }, doubtful: counter.doubtful, peak: counter.peak, events: counter.events,
    quality: { lum: stats.lum / n, move: stats.move / n, crowd: stats.crowd / wa, tiny: stats.tiny / wa, frames: stats.n },
    animals: T.map((t, i) => ({ n: t.id, at: t.countedAt, blob: best[i]?.pic.blob || null, marks: best[i] ? Learn.marks(t, best[i], best[i].pic.crop, T, where) : [], species: kinds[i].species, size: kinds[i].size, coat: kinds[i].coat, cat: seen.R[i].cat, guess: seen.R[i].cat, f: feats[i] })) });
}
/** Refaz uma contagem confirmada em cada nível de rigor, para saber qual teria acertado. */
function learn({ frames: raw, id }) {
  const L = Learn.unpack(raw), counts = Learn.KEYS.map(k => { tuned = Learn.LEVELS[k]; return replay(HerdCounter, L, 0, makeOpts).count; }); tuned = {};
  postMessage({ type: 'learned', id, counts });
}

onmessage = e => {
  const m = e.data;
  chain = chain.then(() => { if (m.sid) sid = m.sid; if (m.target) target = m.target; if (m.type === 'reset') { tuned = Learn.LEVELS[m.level] || {}; twoTiles = !m.live || soloMs < 160; } return m.type === 'init' ? init() : m.type === 'reset' ? reset() : m.type === 'frame' ? frame(m) : m.type === 'finish' ? finish() : m.type === 'learn' ? learn(m) : null; })
    .catch(err => postMessage({ type: 'error', sid: m.sid, stage: m.type, message: String(err?.message || err) }));
};

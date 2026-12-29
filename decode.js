/* Pós-processamento do YOLOX (puro, testável em Node). Pessoas saem numa lista à parte e nunca viram animal. */
(function (root) {
  const ANIMALS = [15, 16, 17, 18, 19, 20, 21, 22, 23, 14], PERSON = 0;
  const grids = {};
  function grid(S) {
    if (grids[S]) return grids[S]; const g = [];
    for (const s of [8, 16, 32]) { const n = S / s; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) g.push(x, y, s); }
    return grids[S] = Float32Array.from(g);
  }
  const biou = (a, b) => { const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]); if (w <= 0 || h <= 0) return 0; const i = w * h; return i / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i); };
  function decodeYolox(out, S, k, ox, oy, conf = 0.12) {
    const g = grid(S), res = [];
    for (let i = 0, p = 0; p < out.length; i += 3, p += 85) {
      const obj = out[p + 4]; if (obj < conf) continue;
      const ps = out[p + 5 + PERSON] * obj, cls = ANIMALS.map(c => out[p + 5 + c] * obj), as = Math.max(...cls);
      if (as < conf && ps < 0.3) continue;
      const s = g[i + 2], cx = (out[p] + g[i]) * s, cy = (out[p + 1] + g[i + 1]) * s, w = Math.exp(out[p + 2]) * s, h = Math.exp(out[p + 3]) * s;
      const box = [(cx - w / 2) / k + ox, (cy - h / 2) / k + oy, (cx + w / 2) / k + ox, (cy + h / 2) / k + oy];
      if (as >= conf) res.push({ box, score: as, cls }); if (ps >= 0.3) res.push({ box, score: ps, person: true });
    }
    return res;
  }
  function nms(a, thr) { a.sort((x, y) => y.score - x.score); const k = []; for (const d of a) if (!k.some(q => biou(q.box, d.box) > thr)) k.push(d); return k; }
  const mergeDetections = raw => ({ animals: nms(raw.filter(d => !d.person), 0.65), people: nms(raw.filter(d => d.person), 0.5) });
  /** Junta os dois recortes de uma imagem deitada: animal na emenda sai pela metade em um deles (ou nos dois). */
  function joinTiles(left, right, x0, x1) {       // recorte esquerdo termina em x1; o direito começa em x0
    const tol = (x1 - x0) * 0.04 + 3, L = left.map(d => ({ ...d, cutR: d.box[2] > x1 - tol })), R = right.map(d => ({ ...d, cutL: d.box[0] < x0 + tol }));
    const ar = b => (b[2] - b[0]) * (b[3] - b[1]), inside = (a, b) => { const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]); return w > 0 && h > 0 ? w * h / ar(a) : 0; };
    const vert = (a, b) => (Math.min(a[3], b[3]) - Math.max(a[1], b[1])) / (Math.max(a[3], b[3]) - Math.min(a[1], b[1]));
    const same = (a, b) => !!a.person === !!b.person;
    for (const a of L) if (a.cutR) for (const b of R) if (b.cutL && !b.gone && same(a, b) && vert(a.box, b.box) > 0.55) {   // metade + metade = um animal
      a.box = [Math.min(a.box[0], b.box[0]), Math.min(a.box[1], b.box[1]), Math.max(a.box[2], b.box[2]), Math.max(a.box[3], b.box[3])]; a.score = Math.max(a.score, b.score); a.cutR = false; b.gone = true; break;
    }
    const keepL = L.filter(a => !(a.cutR && R.some(b => !b.gone && !b.cutL && same(a, b) && inside(a.box, b.box) > 0.7)));
    const keepR = R.filter(b => !b.gone && !(b.cutL && L.some(a => !a.cutR && same(a, b) && inside(b.box, a.box) > 0.7)));
    return keepL.concat(keepR);
  }
  const api = { joinTiles, decodeYolox, mergeDetections };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis);

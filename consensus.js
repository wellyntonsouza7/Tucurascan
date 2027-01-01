/* Conta final por consenso: refaz o rastreio várias vezes sobre o que a IA já viu, com pequenas variações
   (quadros a menos, caixas levemente deslocadas, exigência diferente) e fica com o resultado do meio.
   Assim o mesmo vídeo não muda de total por causa de um quadro que caiu um pouco antes ou depois. */
(function (root) {
  const rng = s => () => (s = (s * 16807) % 2147483647) / 2147483647;
  function replay(Counter, log, seed, makeOpts) {
    const r = rng(seed * 7919 + 13), drop = seed ? [0, .04, .08, .12][seed % 4] : 0, noise = seed ? .025 : 0, high = seed ? .36 + r() * .08 : .4;
    const c = new Counter({ ...makeOpts(), high, keep: true }); let dx = 0, dy = 0, fix = null;
    log.forEach((f, i) => {
      dx += f.shift.dx; dy += f.shift.dy; if (f.shift.fix) fix = { dx: (fix?.dx || 0) + f.shift.fix.dx, dy: (fix?.dy || 0) + f.shift.fix.dy }; if (i && r() < drop) return;     // quadro pulado: o movimento da câmera acumula
      const j = () => 1 + (r() - .5) * 2 * noise, dets = noise ? f.dets.map(d => ({ ...d, x: d.x + (j() - 1) * d.w, y: d.y + (j() - 1) * d.h, w: d.w * j(), h: d.h * j(), o: d })) : f.dets;
      c.update(dets, f.t, fix ? { dx, dy, fix } : { dx, dy }, f.aspect, f.people); dx = dy = 0; fix = null;
    });
    return c;
  }
  function consensus(Counter, log, makeOpts = () => ({}), n = 25) {
    const R = []; for (let s = 1; s <= n; s++) R.push(replay(Counter, log, s, makeOpts));
    R.sort((a, b) => a.count - b.count); const q = p => R[Math.min(n - 1, Math.floor(p * n))].count, count = q(.5);
    const pics = c => c.all.filter(t => t.dets.some(d => d.pic)).length;
    // entre as rodadas que deram o total do meio, fica a que mais tem foto e menos dúvida
    const best = R.filter(c => c.count === count).sort((a, b) => pics(b) - pics(a) || a.doubtful - b.doubtful)[0];
    return { counter: best, count, low: q(.1), high: q(.9) };
  }
  const api = { consensus, replay };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis);

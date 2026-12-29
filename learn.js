/* Aprendizado no aparelho. Nada sai do celular e a rede neural não muda; o que muda é como o app a usa:
   1. Rigor da conta: cada total confirmado pela pessoa é refeito em vários níveis; vale o nível que mais acerta.
   2. Fotos em dúvida: cada resposta (um, dois, repetido) ajusta quais fotos o app aponta para conferir.
   Com poucos exemplos o ajuste é pequeno de propósito, para um erro não estragar as próximas contas. */
(function (root) {
  // do mais rígido ao mais solto; 0 = padrão de fábrica
  const LEVELS = { '-2': { whole: 5, sure: 0.68 }, '-1': { whole: 4, sure: 0.64 }, 0: {}, 1: { whole: 2, sure: 0.55, colorMax: 0.17 }, 2: { whole: 1, sure: 0.5, colorMax: 0.15, crowd: 0.85 } };
  const KEYS = Object.keys(LEVELS).map(Number).sort((a, b) => a - b), MAX_LOTS = 12, MAX_SAMPLES = 400;
  const area = b => b.w * b.h, inter = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

  /** Sinais de cada animal contado: [caixa sem dono dentro dele, largura/altura, nota, porte]. */
  function features(tracks, log, kinds) {
    const at = new Map(), own = new Map(); for (const f of log) for (const d of f.dets) at.set(d, f); for (const t of tracks) for (const d of t.dets || []) own.set(d, t);
    return tracks.map((t, i) => {
      const D = (t.dets || []).filter(d => at.has(d) && at.get(d).t <= t.countedAt + 1500); if (!D.length) return null; let free = 0, wide = 0;
      for (const d of D) { const f = at.get(d); wide += d.w / (d.h * f.aspect); if (f.dets.some(e => e !== d && e.score > .12 && area(e) < area(d) * .85 && area(e) > area(d) * .15 && inter(e, d) / area(e) > .75 && (!own.has(e) || own.get(e) === t))) free++; }
      return [free / D.length, wide / D.length, t.score, kinds[i]?.ratio ?? 1].map(v => Math.round(v * 100) / 100);
    });
  }
  const vec = f => [1, f[0] * 2.5, Math.max(0, f[1] - 1.2), Math.max(0, .75 - f[2]) * 4, Math.abs(1 - f[3])];
  const PRIOR = { dois: [-2.6, 3.2, 0, 0, 0], rep: [-3, 0, 3, 4, 0] };
  const sig = z => 1 / (1 + Math.exp(-z)), dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  /** Regressão logística presa ao ponto de partida: só se afasta dele conforme chegam respostas. */
  function fit(samples, what, lambda = 2) {
    const w0 = PRIOR[what], w = w0.slice(), X = samples.map(s => vec(s.f)), Y = samples.map(s => s.a === what ? 1 : 0); if (!X.length) return w;
    const step = 1 / (lambda + X.reduce((s, x) => s + dot(x, x), 0) / 4);
    for (let k = 0; k < 400; k++) { const g = w.map((v, j) => lambda * (v - w0[j])); X.forEach((x, i) => { const e = sig(dot(w, x)) - Y[i]; x.forEach((v, j) => { g[j] += e * v; }); }); g.forEach((v, j) => { w[j] -= step * v; }); }
    return w;
  }
  const model = mem => ({ dois: fit(mem.samples, 'dois'), rep: fit(mem.samples, 'rep') });
  const suspect = (f, m) => f ? { dois: sig(dot(m.dois, vec(f))), rep: sig(dot(m.rep, vec(f))) } : { dois: 0, rep: 0 };

  /** Nível que menos erra nas contas confirmadas do mesmo tipo (vídeo ou ao vivo). Uma conta move no máximo um nível. */
  function level(lots, mode) {
    const L = lots.filter(l => l.mode === mode); if (!L.length) return 0; let best = 0, cost = Infinity;
    for (const v of KEYS) { if (Math.abs(v) > L.length) continue; const c = L.reduce((s, l) => s + Math.abs(l.counts[KEYS.indexOf(v)] - l.want) / Math.max(10, l.want), 0) / L.length + .03 * Math.abs(v) / L.length; if (c < cost - 1e-9 || c < cost + 1e-9 && Math.abs(v) < Math.abs(best)) { best = v; cost = c; } }
    return best;
  }
  const empty = () => ({ lots: [], samples: [] });
  /** Guarda (ou troca) o que uma contagem confirmada ensinou. */
  function teach(mem, { id, mode, want, counts, samples }) {
    return { lots: [...mem.lots.filter(l => l.id !== id), ...(counts ? [{ id, mode, want, counts }] : [])].slice(-MAX_LOTS), samples: [...mem.samples.filter(s => s.id !== id), ...samples.map(s => ({ id, f: s.f, a: s.a }))].slice(-MAX_SAMPLES) };
  }
  const unpack = frames => frames.map(f => ({ t: f.t, shift: { dx: f.s[0], dy: f.s[1] }, aspect: f.a, people: f.p.map(([x, y, w, h, score]) => ({ x, y, w, h, score })), dets: f.d.map(([x, y, w, h, score, rgb, cls]) => ({ x, y, w, h, score, rgb: rgb.length ? rgb : null, cls })) }));
  const api = { LEVELS, KEYS, features, fit, model, suspect, level, teach, empty, unpack };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Learn = api;
})(typeof self !== 'undefined' ? self : globalThis);

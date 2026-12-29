/* Que bicho é: junta as opiniões do classificador sobre as fotos de cada animal com a do lote inteiro. Puro, testável em Node.
   Modelo: TinyViT (Apache-2.0) com uma camada treinada neste projeto em fotos do Open Images. */
(function (root) {
  const NAMES = ['bovino', 'equino', 'ovino', 'caprino', 'galinha', 'galo', 'pinto'], BIRDS = [4, 5, 6], SURE = [.5, .84, .6];   // galo exige mais: galinha de crista vermelha engana
  const norm = p => { const s = p.reduce((a, b) => a + b, 0) || 1; return p.map(v => v / s); };
  /** Várias fotos do mesmo animal -> uma opinião só (média geométrica: uma foto ruim não decide). */
  const merge = P => P.length ? norm(NAMES.map((_, i) => Math.exp(P.reduce((s, p) => s + Math.log(p[i] + .02), 0) / P.length))) : null;
  /** all: uma opinião por animal (ou null); bird: o detector viu ave?; target: o que a pessoa escolheu. -> [{species, cat}] */
  function decide(all, bird, target = 'auto') {
    const mask = b => NAMES.map((_, i) => BIRDS.includes(i) === !!b ? 1 : 0);
    // o lote quase sempre é de um tipo só: a opinião do conjunto pesa na de cada um
    const herd = NAMES.map(() => .15); all.forEach((p, i) => { if (p) norm(p.map((v, j) => v * mask(bird[i])[j])).forEach((v, j) => { herd[j] += v; }); });
    return all.map((p, i) => {
      if (target === 'ave' || target === 'auto' && bird[i]) { if (!p) return { species: 'ave', cat: null }; const q = norm(BIRDS.map(j => p[j])), k = q.indexOf(Math.max(...q)); return { species: 'ave', cat: q[k] >= SURE[k] ? NAMES[BIRDS[k]] : null }; }
      if (target !== 'auto') return { species: target, cat: null };
      if (!p) return null;
      const h = norm(herd.map((v, j) => v * mask(false)[j])), q = norm(p.map((v, j) => v * mask(false)[j] * (h[j] + .03))); return { species: NAMES[q.indexOf(Math.max(...q))], cat: null };
    });
  }
  /** Filhote? Junta o que a foto parece (y) com o tamanho perto dos outros do lote. k = saída de classify(). É só sugestão. */
  function young(k, y) {
    if (y == null || k.species === 'ave') return k.size; const cow = k.species === 'bovino', r = k.known ? k.ratio : 1;
    return y >= .9 || (cow ? r < .88 && y >= .5 || r < .8 && y >= .33 : r < .85 && y >= .7) ? cow ? 'bezerro' : 'filhote' : 'adulto';
  }
  const api = { young, NAMES, merge, decide };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Bicho = api;
})(typeof self !== 'undefined' ? self : globalThis);

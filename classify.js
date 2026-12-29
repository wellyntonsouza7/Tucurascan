/* Tipo de cada animal: espécie (voto ao longo do trajeto), porte (adulto/bezerro) e pelagem.
   Porte: compara a altura do animal com a de outros à mesma distância da câmera (mesma altura do pé na imagem). */
(function (root) {
  const SPECIES = { 16: 'cao', 17: 'equino', 18: 'ovino', 19: 'bovino' };
  const median = a => { const b = a.slice().sort((x, y) => x - y); return b.length ? b[b.length >> 1] : 0; };
  const high = a => a.slice().sort((x, y) => x - y)[Math.floor(a.length * 0.7)];   // parte escondida encurta a caixa: vale a medida maior
  // rgb médio do dorso -> pelagem
  function coat(rgb) {
    if (!rgb) return 'clara';
    const [r, g, b] = rgb, L = (r + g + b) / 3;
    if (r / (b + 1) > 1.42 && L < 95 || r / (b + 1) > 1.65) return 'vermelha';
    return L > 72 ? 'clara' : 'escura';
  }
  function species(cls) {
    if (!cls) return 'bovino';
    // cls segue ANIMALS do detector: [gato,cao,equino,ovino,bovino,elefante,urso,zebra,girafa,ave]
    const v = { gato: cls[0], ave: cls[9] || 0, cao: cls[1], equino: cls[2] + (cls[7] || 0), ovino: cls[3], bovino: cls[4] + (cls[5] || 0) + (cls[6] || 0) };
    const best = Object.keys(v).sort((a, b) => v[b] - v[a])[0];
    return best !== 'bovino' && v[best] > v.bovino * 1.6 ? best : 'bovino';   // na dúvida, bovino
  }
  /** tracks: [{samples:[[pe,altura]], cls, rgb}] -> [{species, size, coat}] */
  function classify(tracks, kinds) {
    const pts = tracks.map(t => { const top = (t.samples || []).slice(0, 12); return top.length ? [median(top.map(p => p[0])), high(top.map(p => p[1]))] : null; });
    const ok = pts.filter(Boolean); let slope = 0, icpt = ok.length ? median(ok.map(p => p[1])) : 1;
    if (ok.length >= 8) {
      const sl = []; for (let i = 0; i < ok.length; i++) for (let j = i + 1; j < ok.length; j++) { const d = ok[j][0] - ok[i][0]; if (Math.abs(d) > 0.05) sl.push((ok[j][1] - ok[i][1]) / d); }
      slope = Math.max(0, median(sl)); const res = ok.map(p => p[1] - slope * p[0]).sort((a, b) => a - b); icpt = res[Math.floor(res.length * 0.6)];
    }
    return tracks.map((t, i) => { const p = pts[i], ref = p ? Math.max(0.01, icpt + slope * p[0]) : 1, ratio = p ? p[1] / ref : 1;
      const sp = kinds?.[i]?.species || species(t.cls); return { species: sp, known: !!p && (t.samples || []).length >= 4 && ok.length >= 5, size: sp === 'bovino' && ok.length >= 5 && (t.samples || []).length >= 4 && ratio < 0.8 ? 'bezerro' : 'adulto', coat: coat(t.rgb0 || t.rgb), ratio }; });
  }
  const api = { classify, coat, species };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis);

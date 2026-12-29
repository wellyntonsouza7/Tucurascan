/* Saídas do relatório: imagem para WhatsApp e planilha CSV. */
const Report = (() => {
  // categorias por espécie: [chave, singular, plural]; a primeira é a usada em "marcar o resto"
  const CATS = { bovino: [['vaca', 'Vaca', 'Vacas'], ['boi', 'Boi', 'Bois'], ['touro', 'Touro', 'Touros'], ['bezerro', 'Bezerro', 'Bezerros']], ave: [['galinha', 'Galinha', 'Galinhas'], ['galo', 'Galo', 'Galos'], ['pinto', 'Pinto', 'Pintos']], equino: [['cavalo', 'Cavalo', 'Cavalos'], ['egua', 'Égua', 'Éguas'], ['potro', 'Potro', 'Potros']], ovino: [['ovelha', 'Ovelha', 'Ovelhas'], ['carneiro', 'Carneiro', 'Carneiros'], ['cordeiro', 'Cordeiro', 'Cordeiros']], caprino: [['cabra', 'Cabra', 'Cabras'], ['bode', 'Bode', 'Bodes'], ['cabrito', 'Cabrito', 'Cabritos']] };
  const SPECIES = { bovino: 'Gado', equino: 'Cavalos', ovino: 'Carneiros e ovelhas', caprino: 'Cabras e bodes', ave: 'Aves' };
  const ALL = Object.values(CATS).flat(), catName = k => ALL.find(c => c[0] === k)?.[1] || '';
  const main = l => { const c = {}; for (const a of l.animals) if (!a.off) c[a.species] = (c[a.species] || 0) + 1; return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || (SPECIES[l.target] ? l.target : 'bovino'); };
  const unit = l => main(l) === 'ave' ? 'aves' : 'cabeças';
  const NAMES = { ...Object.fromEntries(ALL.map(c => [c[0], c[2]])), adulto: 'Gado adulto', equino: 'Cavalos', ovino: 'Carneiros e ovelhas', caprino: 'Cabras e bodes', ave: 'Aves', outros: 'Sem foto', clara: 'Pelo claro', escura: 'Pelo escuro', vermelha: 'Pelo vermelho' };
  // categoria marcada pelo usuário; sem marcação, vale a sugestão da IA (adulto ou bezerro)
  const cat = a => a.cat || (a.species === 'bovino' ? a.size : a.species);
  function kinds(l) { const c = {}; const add = k => c[k] = (c[k] || 0) + 1; for (const a of l.animals) if (!a.off) { add(cat(a)); if (a.species === 'bovino') add(a.coat); } if (l.extra > 0) c.outros = l.extra; return c; }
  const fmtDate = d => new Date(d).toLocaleString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const fmtDur = ms => { const s = Math.round(ms / 1000), m = Math.floor(s / 60); return m ? `${m} min ${s % 60} s` : `${s} s`; };
  async function card(l, farm) {
    await document.fonts.load('800 100px Archivo'); const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
    const font = (w, s, st = 'normal') => { g.font = `${w} ${s}px Archivo, sans-serif`; if ('fontStretch' in g) g.fontStretch = st; };
    g.fillStyle = '#eef0ea'; g.fillRect(0, 0, W, H); g.fillStyle = '#ffc400';
    g.beginPath(); g.arc(W / 2, 120, 76, Math.PI, 0); g.rect(W / 2 - 76, 119, 152, 60); g.fill(); g.beginPath(); g.moveTo(100, 160); g.arcTo(W - 60, 160, W - 60, 800, 44); g.arcTo(W - 60, 800, 60, 800, 44); g.arcTo(60, 800, 60, 160, 44); g.arcTo(60, 160, 200, 160, 44); g.fill();
    g.fillStyle = '#eef0ea'; g.beginPath(); g.arc(W / 2, 124, 26, 0, 7); g.fill(); g.fillStyle = '#12150f'; g.textBaseline = 'alphabetic';
    font(700, 40); g.fillText((l.lot || 'Contagem do rebanho').slice(0, 30), 110, 262); const t = String(Store.total(l)); let s = 520; do { font(800, s, 'ultra-condensed'); s -= 20; } while (g.measureText(t).width > W - 220); g.fillText(t, 100, 680);
    font(700, 40); g.fillText(unit(l), 110, 756); font(500, 32); const d = fmtDate(l.date); g.fillText(d, W - 110 - g.measureText(d).width, 756);
    let y = 868; font(700, 36);
    if (l.expected) { const df = Store.total(l) - l.expected; g.fillStyle = df ? '#c53a17' : '#1b7441'; g.fillText(df ? `Esperado ${l.expected}: ${df < 0 ? 'faltam ' + -df : 'sobram ' + df}` : `Confere com o esperado (${l.expected})`, 60, y); y += 62; g.fillStyle = '#12150f'; }
    const k = kinds(l); font(600, 34); g.fillText([...ALL.map(c => [c[0], c[2].toLowerCase(), c[1].toLowerCase()]), ['adulto', k.vaca || k.touro ? 'adultos sem marcar' : 'adultos', 'adulto'], ['equino', 'cavalos', 'cavalo'], ['ovino', 'carneiros e ovelhas', 'carneiro ou ovelha'], ['caprino', 'cabras e bodes', 'cabra ou bode'], ['ave', 'aves', 'ave'], ['outros', 'sem foto', 'sem foto']].filter(x => k[x[0]]).map(x => `${k[x[0]]} ${k[x[0]] > 1 ? x[1] : x[2]}`).join(', '), 60, y); y += 36;
    const ph = l.animals.filter(a => a.blob && !a.off && !a.twin).slice(0, 12); for (let i = 0; i < ph.length; i++) { try { const im = await createImageBitmap(ph[i].blob); g.drawImage(im, 60 + (i % 6) * 161, y + Math.floor(i / 6) * 161, 155, 155); } catch { } }
    g.fillStyle = '#5b6253'; font(600, 28); g.fillText(`${farm ? farm + '. ' : ''}Contado por IA com TucuraScan`, 60, H - 40);
    return new Promise(r => c.toBlob(r, 'image/png'));
  }
  const q = v => { v = String(v ?? ''); if (/^[=+\-@]/.test(v) && isNaN(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  const csv = rows => new Blob(['\ufeff' + rows.map(r => r.map(q).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const lotCSV = l => csv([['Lote', 'Data', 'Total', 'Esperado', 'Observação'], [l.lot, fmtDate(l.date), Store.total(l), l.expected ?? '', l.note], [], ['Animal', 'Momento (s)', 'Espécie', 'Categoria', 'Categoria definida por', 'Pelagem (sugestão da IA)'], ...l.animals.filter(a => !a.off).map(a => [a.n, Math.round((a.at || 0) / 1000), a.species, cat(a), a.cat && a.cat !== a.guess ? 'usuário' : 'IA', a.coat])]);
  const allCSV = ls => csv([['Data', 'Lote', 'Total', 'Esperado', 'Diferença', 'Animal', 'Composição', 'Observação'], ...ls.map(l => { const k = kinds(l), t = Store.total(l); return [fmtDate(l.date), l.lot, t, l.expected ?? '', l.expected ? t - l.expected : '', SPECIES[main(l)], Object.keys(NAMES).filter(n => k[n] && !n.match(/^(clara|escura|vermelha)$/)).map(n => `${k[n]} ${NAMES[n]}`).join(', '), l.note]; })]);
  function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 20000); }
  async function share(blob, name, text) { const f = new File([blob], name, { type: blob.type }); if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f], text }); return; } catch (e) { if (e.name === 'AbortError') return; } } download(blob, name); return 'baixado'; }
  return { NAMES, CATS, SPECIES, catName, main, unit, cat, kinds, fmtDate, fmtDur, card, lotCSV, allCSV, share };
})();

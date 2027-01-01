/* Para onde a câmera está apontando. Puro, testável em Node.
   1. Movimento de um quadro para o outro, mesmo num giro rápido.
   2. Lugares já vistos: quando a câmera volta para onde já esteve, reconhece o lugar e corrige o erro acumulado,
      para que os animais já contados ali sejam encontrados onde foram deixados. */
(function (root) {
  const need = () => typeof root.estimateShift === 'function' ? root.estimateShift : require('./tracker.js').estimateShift;
  const half = (g, w, h) => { const W = w >> 1, H = h >> 1, o = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * 2 * w + x * 2; o[y * W + x] = (g[i] + g[i + 1] + g[i + w] + g[i + w + 1]) >> 2; } return o; };
  /** Semelhança (-1 a 1) entre dois quadros com b deslocado de (dx,dy) em relação a a; não liga para mudança de brilho. */
  function ncc(a, b, w, h, dx, dy, st) {
    let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
    for (let y = Math.max(0, -dy); y < Math.min(h, h - dy); y += st) for (let x = Math.max(0, -dx), q = y * w, r = (y + dy) * w + dx; x < Math.min(w, w - dx); x += st) { const u = a[q + x], v = b[r + x]; n++; sa += u; sb += v; aa += u * u; bb += v * v; ab += u * v; }
    if (n < 40) return -1; const va = aa - sa * sa / n, vb = bb - sb * sb / n; return va < n * 4 || vb < n * 4 ? -1 : (ab - sa * sb / n) / Math.sqrt(va * vb);
  }
  const peak = (l, c, r) => { const d = l - 2 * c + r; return d < -1e-6 ? Math.max(-.5, Math.min(.5, (l - r) / (2 * d))) : 0; };
  /** Procura o melhor encaixe em volta de (cx,cy), até R pontos na metade da resolução; depois afina. */
  function align(A, B, w, h, cx = 0, cy = 0, Rx = w * .3, Ry = h * .3) {
    const W = w >> 1, H = h >> 1, lx = Math.floor(W * .66), ly = Math.floor(H * .66); let best = -2, bx = 0, by = 0;
    for (let dy = Math.max(-ly, Math.round(cy / 2 - Ry)); dy <= Math.min(ly, Math.round(cy / 2 + Ry)); dy++) for (let dx = Math.max(-lx, Math.round(cx / 2 - Rx)); dx <= Math.min(lx, Math.round(cx / 2 + Rx)); dx++) { const s = ncc(A.half, B.half, W, H, dx, dy, 2); if (s > best) { best = s; bx = dx; by = dy; } }
    let X = bx * 2, Y = by * 2; best = -2; for (let dy = by * 2 - 2; dy <= by * 2 + 2; dy++) for (let dx = bx * 2 - 2; dx <= bx * 2 + 2; dx++) { const s = ncc(A.full, B.full, w, h, dx, dy, 2); if (s > best) { best = s; X = dx; Y = dy; } }
    const f = (x, y) => ncc(A.full, B.full, w, h, x, y, 2);
    return { dx: (X + peak(f(X - 1, Y), best, f(X + 1, Y))) / w, dy: (Y + peak(f(X, Y - 1), best, f(X, Y + 1))) / w, s: best };
  }
  const OPT = { trust: .8, wide: .6, place: .72, gap: .3, off: .06, max: 40 };
  class Camera {
    constructor(o = {}) { this.o = { ...OPT, ...o }; this.prev = null; this.x = 0; this.y = 0; this.places = []; this.lost = false; }
    /** Retorna { dx, dy } deste quadro e, se reconheceu um lugar, fix: a correção a somar. */
    step(gray, w, h, t) {
      const o = this.o, cur = { full: gray, half: half(gray, w, h) }, p = this.prev; this.prev = cur;
      if (!p || p.full.length !== gray.length) { this.places = [{ ...cur, x: this.x, y: this.y }]; return { dx: 0, dy: 0 }; }
      let m = need()(p.full, gray, w, h), s = ncc(p.full, gray, w, h, Math.round(m.dx * w), Math.round(m.dy * w), 2);
      if (s < o.trust || Math.max(Math.abs(m.dx), Math.abs(m.dy)) * w > 8) { const k = align(p, cur, w, h); if (k.s > s + .02) { m = { dx: k.dx, dy: k.dy }; s = k.s; } }
      const out = { dx: m.dx, dy: m.dy }; if (s < o.wide) { this.lost = true; out.s = s; } this.x -= m.dx; this.y -= m.dy;
      // já estive aqui? compara com os lugares guardados perto de onde acho que estou (todos, se me perdi)
      let hit = null; for (const k of this.places) {
        const ex = k.x - this.x, ey = k.y - this.y; if (!this.lost && Math.hypot(ex, ey * w / h) > .6) continue;
        const a = this.lost ? align(k, cur, w, h) : align(k, cur, w, h, ex * w, ey * w, w * .11, w * .11); if (a.s > (hit ? hit.a.s : o.place)) hit = { k, a };
      }
      if (hit) {
        const fx = this.x - (hit.k.x - hit.a.dx), fy = this.y - (hit.k.y - hit.a.dy);
        if (Math.hypot(fx, fy) > o.off) { out.fix = { dx: fx, dy: fy }; this.x -= fx; this.y -= fy; } this.lost = false;
      }
      if (!this.lost && !this.places.some(k => Math.hypot(k.x - this.x, (k.y - this.y) * w / h) < o.gap)) { this.places.push({ ...cur, x: this.x, y: this.y }); if (this.places.length > o.max) this.places.splice(1, 1); }
      return out;
    }
  }
  const api = { Camera, align, ncc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis);

/* Rastreador de rebanho — conta animais únicos, sem linha, com a câmera na mão.
   1. Compensa o movimento da câmera (tudo vive em coordenadas "do chão", não da tela).
   2. Associa em duas etapas: detecções fortes primeiro, fracas só mantêm quem já existe.
   3. Memória longa: quem some no meio do lote continua lá; quando reaparece perto, com
      tamanho e pelagem parecidos, recupera o mesmo número em vez de contar de novo.
   Sem dependências de DOM (roda em Node nos testes). Unidade: 1 = largura do quadro. */
(function (root) {
  const area = b => b.w * b.h;
  const inter = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const iou = (a, b) => { const i = inter(a, b); return i / (area(a) + area(b) - i + 1e-9); };
  const colorDist = (a, b) => (a && b) ? Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 255 : 0;

  /** Deslocamento da câmera entre dois quadros reduzidos em cinza (w×h). Retorna fração da largura. */
  function estimateShift(prev, cur, w, h, guess, R = 9) {
    if (!prev || !cur) return { dx: 0, dy: 0 };
    const cost = (dx, dy) => {
      let s = 0, n = 0;
      for (let y = Math.max(0, -dy); y < Math.min(h, h - dy); y += 2) for (let x = Math.max(0, -dx); x < Math.min(w, w - dx); x += 2) {
        const d = cur[(y + dy) * w + x + dx] - prev[y * w + x]; s += Math.min(40, d < 0 ? -d : d); n++;
      }
      return n > 60 ? s / n : 1e9;
    };
    let bx = 0, by = 0, best = cost(0, 0) - 0.15;                       // leve preferência por "parado"
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const c = cost(dx, dy); if (c < best) { best = c; bx = dx; by = dy; } }
    const sub = (l, c, r) => { const d = l - 2 * c + r; return d > 1e-6 && l < 1e8 && r < 1e8 ? Math.max(-.5, Math.min(.5, (l - r) / (2 * d))) : 0; };
    const c0 = cost(bx, by);
    return { dx: (bx + sub(cost(bx - 1, by), c0, cost(bx + 1, by))) / w, dy: (by + sub(cost(bx, by - 1), c0, cost(bx, by + 1))) / w };
  }

  const DEFAULTS = { high: 0.4, low: 0.15, minHits: 3, minAge: 600, active: 900, memory: 25000, reach: 0.75, reachGrow: 0.12, reachMax: 1.5, colorMax: 0.2, crowd: 0.75, flat: 2.2, sure: 0.6, piece: 0.55, folk: 1200, free: 0.8, herd: 20000, whole: 3, feet: 0.6, slim: 1.9, few: 6, apart: 3, step: 1.6, blink: 3000, park: 600000, sight: 0.7, overV: 0.6, overC: 0.35, stray: 3, strayMin: 0.6, strayGrow: 0.1 };
  // quanto da caixa b está em cima de animais já contados
  const cover = (b, B) => { let n = 0; for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) { const x = b.x + (i + .5) / 10 * b.w, y = b.y + (j + .5) / 10 * b.h; for (const u of B) if (x > u.x && x < u.x + u.w && y > u.y && y < u.y + u.h) { n++; break; } } return n / 100; };

  class HerdCounter {
    constructor(o = {}) { this.o = { ...DEFAULTS, ...o }; this.reset(); }
    reset() { this.tracks = []; this.nextId = 1; this.count = 0; this.doubtful = 0; this.peak = 0; this.events = []; this.all = []; this.folks = []; this.gap = 200; this.at = null; this.cam = { x: 0, y: 0 }; this.visible = []; }

    /** dets: {x,y,w,h,score,rgb,cls} em fração do quadro. aspect = altura/largura. shift = estimateShift(). */
    update(dets, now, shift = { dx: 0, dy: 0 }, aspect = 1, people = []) {
      dets = dets.filter(d => !people.some(p => iou(p, d) > 0.42 || inter(p, d) / area(d) > 0.72));   // é a pessoa, não um animal
      const o = this.o; if (this.at !== null) this.gap += (Math.min(1000, now - this.at) - this.gap) * 0.1; this.at = now; const step = this.last === undefined ? 0 : Math.min(1000, now - this.last); this.last = now; this.cam.x -= shift.dx; this.cam.y -= shift.dy;
      if (shift.fix) {   // a câmera reconheceu um lugar: corrige onde estou e leva junto quem está sendo visto agora
        const f = shift.fix; this.cam.x -= f.dx; this.cam.y -= f.dy; for (const t of this.tracks) if (now - t.last <= o.active) t.box = { ...t.box, x: t.box.x - f.dx, y: t.box.y - f.dy }; for (const p of this.folks) { p.x -= f.dx; p.y -= f.dy; }
      }
      // quem ficou fora da tela porque a câmera virou não "sumiu": o tempo dele só corre quando o lugar está à vista
      for (const t of this.tracks) if (t.counted && now - t.last > 0) { const b = t.home || t.box; if (inter(b, { x: this.cam.x, y: this.cam.y, w: 1, h: aspect }) < area(b) * o.sight) { t.out = (t.out || 0) + step; t.idle = 0; } else t.idle = (t.idle || 0) + step; }
      this.path = (this.path || []).filter(p => now - p[0] <= 1500); this.path.push([now, this.cam.x, this.cam.y]);
      // a pessoa que a IA deixou de ver por um instante continua ali: não pode virar animal
      this.folks = this.folks.filter(f => now - f.t <= o.folk);
      const ghosts = this.folks.map(f => ({ x: f.x - this.cam.x, y: (f.y - this.cam.y) / aspect, w: f.w, h: f.h }));
      dets = dets.filter(d => !ghosts.some(p => iou(p, d) > 0.45 || inter(p, d) / area(d) > 0.8));
      for (const p of people) this.folks.push({ x: p.x + this.cam.x, y: p.y * aspect + this.cam.y, w: p.w, h: p.h, t: now });
      const D = dets.filter(d => d.score >= o.low).map(d => ({ x: d.x + this.cam.x, y: d.y * aspect + this.cam.y, w: d.w, h: d.h * aspect, score: d.score, rgb: d.rgb, cls: d.cls, src: d,
        cut: d.x < 0.012 || d.x + d.w > 0.988 }));
      // pés tapados por outro animal mais à frente: a altura medida não vale
      for (const d of D) d.hid = D.some(e => e !== d && e.score > 0.3 && e.y + e.h > d.y + d.h * 1.04 && e.y < d.y + d.h && Math.min(e.x + e.w, d.x + d.w) - Math.max(e.x, d.x) > d.w * 0.35);
      // corpo inteiro à vista: pés livres e altura de animal em pé (lombo no meio do bolo não passa)
      for (const d of D) d.whole = d.w / d.h <= o.slim && !D.some(e => e !== d && e.score > 0.4 && e.y + e.h > d.y + d.h + 0.014 && e.y < d.y + d.h - 0.005 && (Math.min(e.x + e.w, d.x + d.w) - Math.max(e.x, d.x)) / d.w > o.feet);
      // separado: não está dentro da caixa de outro, nem quase em cima dela
      for (const d of D) d.apart = !D.some(e => e !== d && e.score > 0.3 && (area(e) > area(d) && inter(e, d) / area(d) > o.crowd || iou(e, d) > 0.5));
      const used = new Set(), hit = new Set();
      const predict = t => { const dt = Math.min(1200, now - t.last); return { x: t.box.x + t.vx * dt, y: t.box.y + t.vy * dt, w: t.box.w, h: t.box.h }; };
      const assign = (cands, dis, gate) => {
        const P = [];
        for (const t of cands) { if (hit.has(t)) continue; const p = predict(t); for (const i of dis) { if (used.has(i)) continue; const s = gate(t, p, D[i]); if (s > 0) P.push([s, t, i]); } }
        P.sort((a, b) => b[0] - a[0]);
        for (const [, t, i] of P) { if (hit.has(t) || used.has(i)) continue; hit.add(t); used.add(i); this._apply(t, D[i], now); if (this.calm) { const c = D[i].src, e = c.x < 0.03 || c.x + c.w > 0.97; if (!e || !t.home || t.home.cut) t.home = { ...t.box, cut: e }; } }
      };
      const near = (t, p, d) => {
        const v = iou(p, d), s = Math.max(p.w, p.h, d.w, d.h), dist = Math.hypot(p.x + p.w / 2 - d.x - d.w / 2, p.y + p.h / 2 - d.y - d.h / 2) / s;
        const r = Math.min(area(p), area(d)) / Math.max(area(p), area(d)), c = colorDist(t.rgb, d.rgb);
        return { v, dist, r, c };
      };
      // onde procurar quem sumiu: a última vez que apareceu, ou onde estava inteiro com a câmera calma (a borda da tela corta o corpo)
      const nearest = (t, d) => { const a = near(t, t.box, d); if (!t.home) return a; const b = near(t, t.home, d); return b.dist < a.dist ? b : a; };
      this.calm = Math.hypot(shift.dx, shift.dy) < 0.04 && !shift.fix;
      const hi = [], lo = []; D.forEach((d, i) => (d.score >= o.high ? hi : lo).push(i));
      const active = this.tracks.filter(t => now - t.last <= o.active);
      const gateA = (t, p, d) => { const q = near(t, p, d); return (q.v > 0.2 || (q.dist < 0.4 && q.r > 0.45)) && q.c < 0.35 ? 1 + q.v + 0.5 * (1 - q.dist) - q.c : 0; };
      assign(active, hi, gateA);
      assign(active, lo, (t, p, d) => { const q = near(t, p, d); return q.v > 0.35 ? 1 + q.v - q.c : 0; });
      // reencontro: animal contado que tinha sumido
      // (vale para não somar de novo; mas "parecido e perto" não é certeza de ser o mesmo, então ele não mostra mais o número)
      const lost = this.tracks.filter(t => t.counted && now - t.last > o.active);
      assign(lost, hi, (t, p, d) => {
        const away = (t.out || 0) >= 400, q = away ? nearest(t, d) : near(t, t.box, d), dt = (now - t.last) / 1000, reach = Math.min(o.reachMax, o.reach + o.reachGrow * dt);
        if (away && (t.idle || 0) < 800 && q.dist > 0.45) return 0;   // o lugar dele acabou de voltar à tela: espera ele aparecer antes de aceitar um vizinho
        return q.dist < reach && q.r > (d.cut || t.cut ? 0.12 : 0.3) && q.c < o.colorMax ? 2 - q.dist / reach - q.c * 2 + q.r * 0.3 : 0;
      });
      for (const t of lost) if (hit.has(t)) t.back = true;
      for (const i of hi) if (!used.has(i)) {
        const d = D[i]; const t = { id: 0, tmp: this.nextId++, box: d, vx: 0, vy: 0, hits: 0, first: now, last: now, counted: false, score: 0, rgb: null, cls: null, samples: [], born: d,
          shown: d.cut || this.path.some(([, x, y]) => { const cx = d.x + d.w / 2 - x, cy = d.y + d.h / 2 - y; return cx < 0.1 || cx > 0.9 || cy < 0 || cy > aspect; }) };   // shown: foi a câmera que o revelou, não ele que chegou
        this.tracks.push(t); hit.add(t); this._apply(t, d, now);
      }
      let added = [];
      // animal novo aparece solto em algum momento; quem só existe em cima do bolo já contado, com a mesma cor, é recontagem
      for (const t of hit) if (!t.counted && !t.loose) t.loose = cover(t.box, this.tracks.filter(u => u !== t && u.counted && now - u.last < o.herd && colorDist(t.rgb, u.rgb) < 0.35).map(u => u.box)) < o.free;
      for (const t of this.tracks) {
        if (t.counted || t.doubt || !hit.has(t) || t.hits < o.minHits || now - t.first < o.minAge) continue;
        if (o.accept && !o.accept(t)) continue;   // não é o tipo de animal que se quer contar
        // muito achatado = lombo aparecendo atrás de outro, telhado, cocho... só conta se aparecer o corpo
        if (t.box.w / t.box.h > o.flat) continue;
        if (!t.loose) { if (!t.wait) t.wait = now; if (now - t.wait > 1500) { t.doubt = true; this.doubtful++; } continue; }
        if ((t.whole || 0) < (this.gap > 260 ? Math.min(1, o.whole) : o.whole)) continue;            // nunca apareceu de corpo inteiro: é pedaço de quem já está no bolo
        if (t.score < o.sure) continue;                    // precisa ter aparecido com clareza ao menos uma vez
        // pedaço (cabeça, lombo no meio do bolo): bem menor que os animais já contados à mesma distância
        if (this.all.length >= 5) { const foot = t.box.y + t.box.h, hs = this.all.map(u => [Math.abs(u.foot - foot), u.tall]).sort((a, b) => a[0] - b[0]).slice(0, 9).map(v => v[1]).sort((a, b) => a - b); if (t.box.h < hs[hs.length >> 1] * o.piece) continue; }
        // nasceu "dentro" de um animal já contado? provavelmente é parte dele / do bolo: dúvida, não conta
        const inside = this.tracks.some(u => u.counted && now - u.last < 1500 && inter(u.box, t.box) / area(t.box) > o.crowd && inter(u.box, t.box) / area(u.box) > 0.25);
        if (inside) { if (!t.wait) t.wait = now; if (now - t.wait < 1500) continue; t.doubt = true; this.doubtful++; continue; }
        // poucos animais na tela: quem só aparece dentro da caixa de outro é pedaço dele
        if (this.peak <= o.few && this.count && ((t.apart || 0) < o.apart || t.apart < t.hits * 0.6)) continue;
        // revelado pela câmera em cima do lugar de um já contado que não está sendo visto: é o mesmo, agora com outra parte do corpo à mostra
        // (meio corpo cortado pela borda pode ter outra cor: frente escura, traseira clara)
        const over = !t.shown ? null : this.tracks.filter(u => u !== t && u.counted && now - u.last > this.gap * 2 ).map(u => [Math.max(...[u.box, u.home].filter(Boolean).map(b => inter(b, t.born) / Math.min(area(b), area(t.born)))), u]).filter(([v, u]) => v > o.overV && colorDist(u.rgb, t.rgb) < (u.home?.cut && v > 0.7 && Math.min(area(u.home), area(t.born)) / Math.max(area(u.home), area(t.born)) > 0.5 ? 1 : o.overC)).sort((a, b) => b[0] - a[0])[0]?.[1];
        // a câmera saiu e voltou: se ali perto falta um já contado que ninguém reencontrou, é ele que andou enquanto não era visto
        const gone = this.tracks.filter(u => u !== t && u.counted && ((u.out || 0) >= 400 || u.cut && u.home) && now - u.last > this.gap * 2 && u.last < t.first).map(u => [nearest(u, t.born), u]).filter(([q, u]) => q.dist < ((u.out || 0) >= 400 ? Math.min(o.stray, o.strayMin + o.strayGrow * (now - u.last) / 1000) : 0.6) && q.c < o.colorMax && q.r > (u.cut ? 0.08 : 0.15)).sort((a, b) => a[0].dist - b[0].dist)[0]?.[1];
        // poucos animais na tela: se um já contado acabou de sumir ao lado de onde este surgiu, e é parecido, é ele que andou
        const same = this.peak > o.few ? null : this.tracks.filter(u => u !== t && u.counted && !u.cut && now - u.last > o.active && t.first > u.last && t.first - u.last < o.blink && !t.born.cut).map(u => { const q = near(u, u.box, t.born); return [q.dist, q, u]; }).filter(([, q]) => q.dist < o.step && q.r > 0.4 && q.c < 0.12).sort((a, b) => a[0] - b[0])[0]?.[2];
        const was = over || gone || same; if (was) { Object.assign(was, { box: t.box, home: t.home || was.home, vx: t.vx, vy: t.vy, cut: t.cut, last: t.last, src: t.src, back: true, out: 0, hits: was.hits + t.hits }); if (t.dets) was.dets.push(...t.dets); if (t.cls && was.cls) was.cls = was.cls.map((v, i) => v + t.cls[i]); t.gone = true; hit.delete(t); hit.add(was); continue; }
        t.counted = true; t.id = ++this.count; t.countedAt = now; t.foot = t.box.y + t.box.h; t.tall = t.box.h; this.all.push(t); this.events.push({ t: now, id: t.id }); added.push(t);
      }
      this.tracks = this.tracks.filter(t => !t.gone && (now - t.last <= (t.counted ? o.memory + Math.min(o.park, t.out || 0) : o.active)));
      this.visible = [...hit]; this.peak = Math.max(this.peak, hi.length);
      return added;
    }
    _apply(t, d, now) {
      const dt = now - t.last;
      // etiqueta só continua com quem foi seguido sem perda e sem pulo; na dúvida, o número não aparece mais
      if (t.counted && !t.back && (dt > this.gap * 2.5 || iou({ ...t.box, x: t.box.x + t.vx * dt, y: t.box.y + t.vy * dt }, d) < 0.3)) t.back = true;
      if (dt > 0 && dt < 1500) { const a = 0.35, k = v => Math.max(-6e-4, Math.min(6e-4, v)); t.vx = k(t.vx * (1 - a) + (d.x + d.w / 2 - t.box.x - t.box.w / 2) / dt * a); t.vy = k(t.vy * (1 - a) + (d.y + d.h / 2 - t.box.y - t.box.h / 2) / dt * a); }
      else if (dt >= 1500) t.vx = t.vy = 0;
      t.box = { x: d.x, y: d.y, w: d.w, h: d.h }; t.cut = d.cut; t.last = now; t.out = 0; t.hits++; if (d.whole) t.whole = (t.whole || 0) + 1; if (d.apart) t.apart = (t.apart || 0) + 1; t.score = Math.max(t.score, d.score); t.src = d.src; if (this.o.keep) (t.dets ||= []).push(d.src.o || d.src);
      if (d.rgb) t.rgb = t.rgb ? t.rgb.map((v, i) => v * 0.85 + d.rgb[i] * 0.15) : d.rgb.slice();
      // amostra de porte: pé e altura na imagem, só com o corpo inteiro visível
      if (!d.cut && !d.hid && d.w / d.h < 2 && d.w / d.h > 0.6 && t.samples.length < 12) t.samples.push([d.y + d.h, d.h]);   // primeiros instantes = antes de entrar no bolo; coordenada compensada da câmera
      if (d.rgb && t.hits <= 12) t.rgb0 = t.rgb0 ? t.rgb0.map((v, i) => v + (d.rgb[i] - v) / t.hits) : d.rgb.slice();
      if (d.cls) t.cls = t.cls ? t.cls.map((v, i) => v + d.cls[i]) : d.cls.slice();
    }
  }
  const api = { HerdCounter, estimateShift, iou };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else Object.assign(root, api);
})(typeof self !== 'undefined' ? self : globalThis);

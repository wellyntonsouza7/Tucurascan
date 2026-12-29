/* Rastreador de animais SEM linha de contagem.
   Cada animal recebe um número (ID) que o acompanha entre os quadros. Conta-se cada animal
   uma única vez, quando ele é confirmado (visto em vários quadros seguidos).
   Independente do DOM para poder ser testado em Node. */
(function (root) {
  class HerdCounter {
    constructor(o = {}) {
      this.maxMiss = o.maxMiss ?? 2000;     // ms sem ver o animal antes de esquecê-lo (ele pode estar atrás de outro)
      this.minHits = o.minHits ?? 3;        // quadros para confirmar um animal
      this.reset();
    }
    reset() { this.tracks = []; this.nextId = 1; this.count = 0; this.peak = 0; this.events = []; }

    static iou(a, b) {
      const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
      const i = Math.max(0, x2 - x1) * Math.max(0, y2 - y1), u = a.w * a.h + b.w * b.h - i;
      return u > 0 ? i / u : 0;
    }

    /** @param dets caixas normalizadas {x,y,w,h,score} @param now ms (tempo do vídeo ou relógio) @returns novos animais confirmados */
    update(dets, now) {
      const pairs = [];
      dets.forEach((d, di) => {
        const cx = d.x + d.w / 2, cy = d.y + d.h / 2;
        this.tracks.forEach((t, ti) => {
          const dt = Math.max(0, now - t.lastSeen);
          const px = t.cx + t.vx * dt, py = t.cy + t.vy * dt;              // onde ele deve estar agora
          const pb = { x: px - t.box.w / 2, y: py - t.box.h / 2, w: t.box.w, h: t.box.h };
          const iou = HerdCounter.iou(d, pb);
          const size = Math.max(0.02, Math.max(t.box.w, t.box.h, d.w, d.h));
          const dist = Math.hypot(cx - px, cy - py) / size;
          // formato parecido (evita trocar um bezerro por um boi grande)
          const ratio = Math.min(d.w * d.h, t.box.w * t.box.h) / Math.max(d.w * d.h, t.box.w * t.box.h);
          if ((iou > 0.1 || dist < 0.7) && ratio > 0.25) pairs.push({ di, ti, s: iou + (1 - Math.min(1, dist)) * 0.5 + ratio * 0.1 });
        });
      });
      pairs.sort((a, b) => b.s - a.s);
      const uD = new Set(), uT = new Set(); let confirmed = 0;
      for (const p of pairs) {
        if (uD.has(p.di) || uT.has(p.ti)) continue; uD.add(p.di); uT.add(p.ti);
        const t = this.tracks[p.ti], d = dets[p.di], cx = d.x + d.w / 2, cy = d.y + d.h / 2, dt = Math.max(1, now - t.lastSeen);
        const a = 0.5; t.vx = t.vx * (1 - a) + ((cx - t.cx) / dt) * a; t.vy = t.vy * (1 - a) + ((cy - t.cy) / dt) * a;
        t.cx = cx; t.cy = cy; t.box = d; t.hits++; t.lastSeen = now; t.score = d.score;
        if (!t.counted && t.hits >= this.minHits) { t.counted = true; this.count++; confirmed++; this.events.push({ t: now }); }
      }
      dets.forEach((d, di) => { if (!uD.has(di)) this.tracks.push({ id: this.nextId++, box: d, cx: d.x + d.w / 2, cy: d.y + d.h / 2, vx: 0, vy: 0, hits: 1, lastSeen: now, counted: false, score: d.score }); });
      this.tracks = this.tracks.filter(t => now - t.lastSeen <= this.maxMiss);
      this.peak = Math.max(this.peak, dets.length);
      return confirmed;
    }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { HerdCounter }; else root.HerdCounter = HerdCounter;
})(typeof window !== 'undefined' ? window : globalThis);

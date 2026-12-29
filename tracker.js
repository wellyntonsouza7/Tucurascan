/* Rastreador simples + contagem por cruzamento de linha.
   Independente do DOM para poder ser testado em Node. */
(function (root) {
  class LineCounter {
    /**
     * @param {object} o
     * @param {number} o.maxMissMs  tempo sem ver o animal antes de descartar a trilha
     * @param {number} o.minHits    detecções mínimas para a trilha valer
     */
    constructor(o = {}) {
      this.maxMissMs = o.maxMissMs ?? 900;
      this.minHits = o.minHits ?? 3;
      this.tracks = [];
      this.nextId = 1;
      this.count = 0;
      this.events = []; // {t}
    }

    reset() { this.tracks = []; this.nextId = 1; this.count = 0; this.events = []; }

    static iou(a, b) {
      const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
      const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
      const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
      const u = a.w * a.h + b.w * b.h - inter;
      return u > 0 ? inter / u : 0;
    }

    /**
     * @param {Array<{x,y,w,h,score}>} dets  caixas normalizadas 0..1
     * @param {number} now   ms
     * @param {{axis:'y'|'x', pos:number}} line  posição normalizada
     * @returns {number} novos cruzamentos neste quadro
     */
    update(dets, now, line) {
      const pairs = [];
      dets.forEach((d, di) => {
        const cx = d.x + d.w / 2, cy = d.y + d.h / 2;
        this.tracks.forEach((t, ti) => {
          const iou = LineCounter.iou(d, t.box);
          // distância normalizada pelo tamanho do animal (ajuda quando andam rápido)
          const dist = Math.hypot(cx - t.cx, cy - t.cy) / Math.max(0.02, Math.max(t.box.w, t.box.h));
          const score = iou + Math.max(0, 1 - dist) * 0.6;
          if (iou > 0.05 || dist < 0.9) pairs.push({ di, ti, score });
        });
      });
      pairs.sort((a, b) => b.score - a.score);
      const usedD = new Set(), usedT = new Set();
      let crossed = 0;

      for (const p of pairs) {
        if (usedD.has(p.di) || usedT.has(p.ti)) continue;
        usedD.add(p.di); usedT.add(p.ti);
        const t = this.tracks[p.ti], d = dets[p.di];
        const cx = d.x + d.w / 2, cy = d.y + d.h / 2;
        const prev = line.axis === 'y' ? t.cy : t.cx;
        const cur = line.axis === 'y' ? cy : cx;
        t.hits++; t.lastSeen = now; t.box = d; t.cx = cx; t.cy = cy; t.score = d.score; t.missed = false;
        if (!t.counted && t.hits >= this.minHits &&
            ((prev < line.pos && cur >= line.pos) || (prev > line.pos && cur <= line.pos))) {
          t.counted = true; this.count++; crossed++; this.events.push({ t: now });
        }
      }

      dets.forEach((d, di) => {
        if (usedD.has(di)) return;
        const cx = d.x + d.w / 2, cy = d.y + d.h / 2;
        this.tracks.push({ id: this.nextId++, box: d, cx, cy, hits: 1, lastSeen: now, counted: false, score: d.score });
      });

      this.tracks = this.tracks.filter(t => now - t.lastSeen <= this.maxMissMs);
      return crossed;
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { LineCounter };
  else root.LineCounter = LineCounter;
})(typeof window !== 'undefined' ? window : globalThis);

/* Detector de animais (YOLOv8n em ONNX, roda no próprio aparelho via WebAssembly).
   Conta bois, vacas, bezerros etc. e separa pessoas (pessoas NUNCA entram na contagem). */
(function (root) {
  const S = 640;
  const ANIMAL = new Set([17, 18, 19, 20, 21]);   // cavalo, ovelha, vaca, elefante, urso: bezerros/bois escuros caem nessas classes
  const PERSON = 0;

  function iou(a, b) {
    const x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]), x2 = Math.min(a[2], b[2]), y2 = Math.min(a[3], b[3]);
    const i = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    return i / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i + 1e-9);
  }
  function nms(items, thr) {
    items.sort((a, b) => b.score - a.score);
    const keep = [];
    for (const it of items) if (!keep.some(k => iou(k.box, it.box) > thr)) keep.push(it);
    return keep;
  }

  // Pós-processamento puro (testável sem navegador). out = saída [1,84,8400] achatada.
  function decode(out, scale, imgW, imgH, opts = {}) {
    const conf = opts.conf ?? 0.22, nmsThr = opts.nms ?? 0.5, N = 8400;
    const animals = [], people = [];
    for (let i = 0; i < N; i++) {
      let best = -1, bs = 0;
      for (let c = 0; c < 80; c++) { const v = out[(4 + c) * N + i]; if (v > bs) { bs = v; best = c; } }
      if (bs < conf) continue;
      const isA = ANIMAL.has(best); if (!isA && best !== PERSON) continue;
      const cx = out[i], cy = out[N + i], w = out[2 * N + i], h = out[3 * N + i];
      const box = [(cx - w / 2) / scale, (cy - h / 2) / scale, (cx + w / 2) / scale, (cy + h / 2) / scale];
      (isA ? animals : people).push({ box, score: bs });
    }
    const A = nms(animals, nmsThr), P = nms(people, nmsThr);
    // um "animal" que na verdade é a pessoa (mesma caixa, pessoa mais confiante) é descartado
    const A2 = A.filter(a => !P.some(p => iou(a.box, p.box) > 0.5 && p.score >= a.score));
    const norm = b => ({ x: Math.max(0, b[0] / imgW), y: Math.max(0, b[1] / imgH), w: (Math.min(b[2], imgW) - Math.max(0, b[0])) / imgW, h: (Math.min(b[3], imgH) - Math.max(0, b[1])) / imgH });
    const fin = it => ({ ...norm(it.box), score: it.score });
    return { animals: A2.map(fin).filter(d => d.w > 0.01 && d.h > 0.01), people: P.map(fin) };
  }

  class Detector {
    constructor() { this.session = null; this.cv = document.createElement('canvas'); this.cv.width = this.cv.height = S; this.cx = this.cv.getContext('2d', { willReadFrequently: true }); this.buf = new Float32Array(3 * S * S); }
    async load(onProgress) {
      ort.env.wasm.wasmPaths = new URL('vendor/ort/', location.href).href;
      ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
      onProgress?.(0.1);
      const res = await fetch('models/yolov8n.onnx'); if (!res.ok) throw new Error('Não consegui baixar o modelo de IA.');
      const total = +res.headers.get('content-length') || 12.8e6, rd = res.body.getReader(), parts = []; let got = 0;
      for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; onProgress?.(0.1 + 0.7 * Math.min(1, got / total)); }
      const bytes = new Uint8Array(got); let o = 0; for (const p of parts) { bytes.set(p, o); o += p.length; }
      this.session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      this.input = this.session.inputNames[0];
      onProgress?.(1);
    }
    /** @param {HTMLVideoElement|HTMLCanvasElement|HTMLImageElement} src */
    async detect(src, imgW, imgH, opts) {
      const scale = Math.min(S / imgW, S / imgH), nw = Math.round(imgW * scale), nh = Math.round(imgH * scale);
      this.cx.fillStyle = 'rgb(114,114,114)'; this.cx.fillRect(0, 0, S, S);
      this.cx.drawImage(src, 0, 0, nw, nh);
      const d = this.cx.getImageData(0, 0, S, S).data, P = S * S, b = this.buf;
      for (let i = 0, j = 0; i < P; i++, j += 4) { b[i] = d[j] / 255; b[P + i] = d[j + 1] / 255; b[2 * P + i] = d[j + 2] / 255; }
      const r = await this.session.run({ [this.input]: new ort.Tensor('float32', b, [1, 3, S, S]) });
      return decode(r[this.session.outputNames[0]].data, scale, imgW, imgH, opts);
    }
  }

  const api = { Detector, decode };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.AnimalDetector = api;
})(typeof window !== 'undefined' ? window : globalThis);

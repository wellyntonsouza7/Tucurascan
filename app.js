(() => {
  const $ = id => document.getElementById(id);
  const views = ['home', 'scan', 'report'];
  const show = v => views.forEach(n => $('view-' + n).classList.toggle('active', n === v));
  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); };

  const video = $('video'), canvas = $('overlay'), ctx = canvas.getContext('2d');
  const counter = new LineCounter();
  const TARGET = new Set(['cow']);      // COCO-SSD identifica bovinos como "cow"
  const MIN_SCORE = 0.45;

  let model = null, modelPromise = null;
  let mode = 'live';                    // 'live' | 'file'
  let running = false, stream = null, fileUrl = null;
  let line = { axis: 'y', pos: 0.5 };
  let startedAt = 0, peak = 0, confSum = 0, confN = 0, samples = [];
  let lastSnap = '', raf = 0, lastDetectAt = 0;
  let session = null;

  /* ---------- histórico ---------- */
  const KEY = 'tucurascan.history.v1';
  const loadHist = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
  const saveHist = h => { try { localStorage.setItem(KEY, JSON.stringify(h.slice(0, 30))); } catch { toast('Sem espaço para salvar'); } };
  function renderHistory() {
    const h = loadHist(), ul = $('history');
    ul.innerHTML = '';
    $('history-empty').hidden = h.length > 0;
    $('btn-clear').hidden = h.length === 0;
    h.forEach((r, i) => {
      const li = document.createElement('li');
      li.innerHTML = `<img alt="" src="${r.snap || ''}"><div class="n">${r.total}</div>
        <div class="m"><b></b><span>${new Date(r.date).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · ${r.mode === 'live' ? 'Ao vivo' : 'Vídeo'}</span></div>
        <button class="del" aria-label="Apagar"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
      li.querySelector('b').textContent = r.note || 'Contagem de rebanho';
      li.querySelector('.del').onclick = () => { const x = loadHist(); x.splice(i, 1); saveHist(x); renderHistory(); };
      ul.appendChild(li);
    });
  }
  $('btn-clear').onclick = () => { if (confirm('Apagar todo o histórico?')) { saveHist([]); renderHistory(); } };

  /* ---------- modelo de IA ---------- */
  function loadModel() {
    if (model) return Promise.resolve(model);
    if (modelPromise) return modelPromise;
    const bar = $('loading-bar');
    bar.style.width = '15%';
    modelPromise = (async () => {
      if (!window.cocoSsd) throw new Error('Biblioteca de IA não carregou. Verifique a internet.');
      bar.style.width = '40%';
      const m = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
      bar.style.width = '100%';
      model = m; return m;
    })().catch(e => { modelPromise = null; throw e; });
    return modelPromise;
  }

  /* ---------- fluxo de telas ---------- */
  function setStatus(txt, live) { $('status-text').textContent = txt; $('status').classList.toggle('live', !!live); }
  function setCount(n, pop) {
    const el = $('count'); el.textContent = n;
    if (pop) { el.classList.add('pop'); setTimeout(() => el.classList.remove('pop'), 160); }
  }

  async function openScan(m) {
    mode = m; resetSession(); show('scan');
    $('btn-speed').hidden = m !== 'file';
    $('hint').textContent = m === 'live'
      ? 'Posicione a linha por onde o gado vai passar e toque para começar.'
      : 'Ajuste a linha e toque para analisar o vídeo.';
    $('loading').hidden = false; $('loading-text').textContent = 'Carregando IA…';
    try {
      await loadModel();
      if (m === 'live') await startCamera();
      $('loading').hidden = true; setStatus('Pronto', false);
      drawOverlay([]);
    } catch (e) {
      console.error(e); $('loading').hidden = true;
      toast(e.name === 'NotAllowedError' ? 'Permita o acesso à câmera' : (e.message || 'Erro ao iniciar'));
      leaveScan();
    }
  }

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Câmera indisponível neste navegador (use HTTPS).');
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false
    });
    video.srcObject = stream; video.loop = false;
    await video.play();
    fitCanvas();
  }

  function stopMedia() {
    cancelAnimationFrame(raf); running = false;
    video.pause();
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    video.srcObject = null;
    if (fileUrl) { URL.revokeObjectURL(fileUrl); fileUrl = null; }
    video.removeAttribute('src');
  }
  function leaveScan() { stopMedia(); $('btn-start').classList.remove('running'); show('home'); renderHistory(); }

  function resetSession() {
    counter.reset(); peak = 0; confSum = 0; confN = 0; samples = []; lastSnap = ''; lastDetectAt = 0;
    setCount(0); $('progress').hidden = true; $('progress-bar').style.width = '0';
  }

  /* ---------- canvas ---------- */
  function fitCanvas() {
    const r = $('stage').getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = r.width * dpr; canvas.height = r.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  addEventListener('resize', () => { if ($('view-scan').classList.contains('active')) { fitCanvas(); drawOverlay([]); } });

  // área do vídeo dentro do canvas (object-fit: contain)
  function videoRect() {
    const W = canvas.clientWidth, H = canvas.clientHeight;
    const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
    const s = Math.min(W / vw, H / vh), w = vw * s, h = vh * s;
    return { x: (W - w) / 2, y: (H - h) / 2, w, h };
  }

  function drawOverlay(dets) {
    const W = canvas.clientWidth, H = canvas.clientHeight;
    ctx.clearRect(0, 0, W, H);
    const r = videoRect();
    // linha de contagem
    ctx.save();
    ctx.strokeStyle = '#f2b134'; ctx.lineWidth = 3; ctx.setLineDash([12, 8]);
    ctx.shadowColor = '#000'; ctx.shadowBlur = 6;
    ctx.beginPath();
    if (line.axis === 'y') { const y = r.y + r.h * line.pos; ctx.moveTo(r.x, y); ctx.lineTo(r.x + r.w, y); }
    else { const x = r.x + r.w * line.pos; ctx.moveTo(x, r.y); ctx.lineTo(x, r.y + r.h); }
    ctx.stroke(); ctx.restore();

    // caixas
    for (const t of counter.tracks) {
      if (t.hits < 2) continue;
      const b = t.box, x = r.x + b.x * r.w, y = r.y + b.y * r.h, w = b.w * r.w, h = b.h * r.h;
      const col = t.counted ? '#7ddc8a' : '#ffffff';
      ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.roundRect(x, y, w, h, 8); ctx.stroke();
      ctx.fillStyle = col; ctx.font = '700 12px Inter,sans-serif';
      const label = `#${t.id}${t.counted ? ' ✓' : ''}`; const tw = ctx.measureText(label).width + 10;
      ctx.fillRect(x, y - 20, tw, 20); ctx.fillStyle = '#10200f'; ctx.fillText(label, x + 5, y - 6);
    }
  }

  /* ---------- detecção ---------- */
  async function loop() {
    if (!running) return;
    const now = performance.now();
    if (video.readyState >= 2 && !(mode === 'file' && video.ended)) {
      let preds = [];
      try { preds = await model.detect(video, 20, 0.3); } catch (e) { console.warn(e); }
      const dets = preds.filter(p => TARGET.has(p.class) && p.score >= MIN_SCORE).map(p => ({
        x: p.bbox[0] / video.videoWidth, y: p.bbox[1] / video.videoHeight,
        w: p.bbox[2] / video.videoWidth, h: p.bbox[3] / video.videoHeight, score: p.score
      }));
      const t = mode === 'file' ? video.currentTime * 1000 : performance.now();
      const crossed = counter.update(dets, t, line);
      peak = Math.max(peak, dets.length);
      dets.forEach(d => { confSum += d.score; confN++; });
      if (crossed) { setCount(counter.count, true); navigator.vibrate?.(40); }
      drawOverlay(dets);
      if (mode === 'file' && video.duration) $('progress-bar').style.width = (video.currentTime / video.duration * 100) + '%';
    }
    if (mode === 'file' && video.ended) return finish();
    raf = requestAnimationFrame(loop);
  }

  function start() {
    if (running) return;
    running = true; startedAt = performance.now();
    $('btn-start').classList.add('running');
    setStatus(mode === 'live' ? 'Contando' : 'Analisando', true);
    $('hint').textContent = mode === 'live' ? 'Toque no botão para finalizar.' : 'Analisando vídeo…';
    if (mode === 'file') { $('progress').hidden = false; video.currentTime = 0; video.play(); }
    raf = requestAnimationFrame(loop);
  }

  function snapshot() {
    const c = document.createElement('canvas'); const s = 480 / (video.videoWidth || 480);
    c.width = 480; c.height = Math.round((video.videoHeight || 270) * s);
    const g = c.getContext('2d'); g.drawImage(video, 0, 0, c.width, c.height);
    for (const t of counter.tracks) {
      const b = t.box; g.strokeStyle = t.counted ? '#7ddc8a' : '#fff'; g.lineWidth = 2;
      g.strokeRect(b.x * c.width, b.y * c.height, b.w * c.width, b.h * c.height);
    }
    return c.toDataURL('image/jpeg', 0.6);
  }

  function finish() {
    const dur = (mode === 'file' ? video.duration * 1000 : performance.now() - startedAt);
    lastSnap = snapshot();
    session = {
      total: counter.count, date: Date.now(), mode, durMs: dur, peak,
      conf: confN ? confSum / confN : 0, events: counter.events.map(e => mode === 'live' ? e.t - startedAt : e.t), snap: lastSnap, note: ''
    };
    stopMedia(); $('btn-start').classList.remove('running');
    openReport();
  }

  /* ---------- relatório ---------- */
  const fmtDur = ms => { const s = Math.round(ms / 1000), m = Math.floor(s / 60); return m ? `${m}min ${s % 60}s` : `${s}s`; };
  function openReport() {
    const s = session;
    $('r-total').textContent = s.total; $('r-edit').value = s.total; $('r-note').value = '';
    $('r-date').textContent = new Date(s.date).toLocaleString('pt-BR', { dateStyle: 'long', timeStyle: 'short' });
    $('r-snap').src = s.snap;
    $('r-dur').textContent = fmtDur(s.durMs); $('r-peak').textContent = s.peak;
    $('r-conf').textContent = s.conf ? Math.round(s.conf * 100) + '%' : '—';
    drawChart(s);
    show('report');
  }
  function drawChart(s) {
    const svg = $('r-chart'), N = 16, span = Math.max(1, s.durMs), bins = Array(N).fill(0);
    s.events.forEach(t => { bins[Math.min(N - 1, Math.max(0, Math.floor(t / span * N)))]++; });
    const mx = Math.max(1, ...bins), w = 320 / N;
    svg.innerHTML = bins.map((b, i) => {
      const h = Math.max(2, (b / mx) * 80);
      return `<rect x="${i * w + 2}" y="${88 - h}" width="${w - 4}" height="${h}" rx="3" fill="${b ? '#f2b134' : '#2b4435'}"/>`;
    }).join('');
  }
  const setTotal = n => { n = Math.max(0, n | 0); session.total = n; $('r-edit').value = n; $('r-total').textContent = n; };
  $('r-minus').onclick = () => setTotal(session.total - 1);
  $('r-plus').onclick = () => setTotal(session.total + 1);
  $('r-edit').oninput = e => setTotal(+e.target.value || 0);
  $('r-save').onclick = () => {
    session.note = $('r-note').value.trim();
    const h = loadHist(); h.unshift(session); saveHist(h); toast('Contagem salva!'); leaveReport();
  };
  $('r-share').onclick = async () => {
    const text = `TucuraScan — ${session.total} cabeças contadas em ${new Date(session.date).toLocaleString('pt-BR')}` + ($('r-note').value ? ` (${$('r-note').value})` : '');
    try { if (navigator.share) await navigator.share({ title: 'TucuraScan', text }); else { await navigator.clipboard.writeText(text); toast('Resumo copiado'); } } catch { }
  };
  function leaveReport() { show('home'); renderHistory(); }
  $('btn-report-back').onclick = leaveReport;
  $('r-new').onclick = () => { leaveReport(); };

  /* ---------- eventos ---------- */
  $('btn-live').onclick = () => openScan('live');
  $('btn-upload').onclick = () => $('file-input').click();
  $('file-input').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    await openScan('file');
    if ($('view-scan').classList.contains('active')) {
      fileUrl = URL.createObjectURL(f); video.src = fileUrl; video.loop = false; video.muted = true;
      await new Promise(r => video.onloadeddata = r);
      video.currentTime = 0; fitCanvas(); drawOverlay([]);
    }
  };
  $('btn-back').onclick = leaveScan;
  $('btn-start').onclick = () => { if (!running) start(); else finish(); };
  $('line-pos').oninput = e => { line.pos = e.target.value / 100; if (!running) drawOverlay([]); };
  $('btn-orient').onclick = () => {
    line.axis = line.axis === 'y' ? 'x' : 'y';
    $('btn-orient').textContent = line.axis === 'y' ? 'Horizontal ↔' : 'Vertical ↕';
    if (!running) drawOverlay([]);
  };
  const speeds = [1, 2, 4]; let si = 0;
  $('btn-speed').onclick = () => { si = (si + 1) % speeds.length; video.playbackRate = speeds[si]; $('btn-speed').textContent = speeds[si] + '×'; };
  video.addEventListener('loadedmetadata', () => { fitCanvas(); });
  video.addEventListener('ended', () => { if (running && mode === 'file') finish(); });

  // iOS/Safari: pausa se a aba ficar oculta
  document.addEventListener('visibilitychange', () => { if (document.hidden && running && mode === 'file') video.pause(); else if (running && mode === 'file') video.play(); });

  /* ---------- PWA ---------- */
  let deferred;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('btn-install').hidden = false; });
  $('btn-install').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('btn-install').hidden = true; };
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { }));

  renderHistory();
})();

(() => {
  const $ = id => document.getElementById(id);
  const views = ['home', 'scan', 'report'];
  const show = v => views.forEach(n => $('view-' + n).classList.toggle('active', n === v));
  const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2600); };

  const video = $('video'), canvas = $('overlay'), ctx = canvas.getContext('2d');
  const detector = new AnimalDetector.Detector();
  // Sem linha: cada animal é contado uma vez, quando confirmado em vários quadros. Pessoas nunca entram.
  const counter = new HerdCounter({ minHits: 5, maxMiss: 3000 });
  const CONF = 0.3;                      // confiança mínima da IA
  const STEP = 0.3;                      // vídeo enviado: analisa 1 quadro a cada 0,3 s de vídeo

  let modelPromise = null, ready = false;
  let mode = 'live';                     // 'live' | 'file'
  let running = false, stream = null, fileUrl = null, token = 0;
  let startedAt = 0, peak = 0, confSum = 0, confN = 0, lastSnap = '', lastNow = 0, lastPeople = [], session = null;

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
  const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
  function loadModel() {
    if (ready) return Promise.resolve();
    if (modelPromise) return modelPromise;
    modelPromise = withTimeout(detector.load(p => { const b = $('loading-bar'); if (b) b.style.width = Math.round(p * 100) + '%'; }), 120000,
      'Demorou demais para baixar a IA. Verifique a internet e tente de novo.')
      .then(() => { ready = true; })
      .catch(e => { modelPromise = null; throw e; });
    return modelPromise;
  }

  /* ---------- erros visíveis (nada de tela escura sem explicação) ---------- */
  function showError(msg) {
    console.error(msg); token++; running = false; cancelAnimationFrame(rafId);
    const l = $('loading'); l.hidden = false;
    l.innerHTML = '<p class="err-title">Algo deu errado</p><p class="err-msg"></p><button class="chip" id="err-back">Voltar</button>';
    l.querySelector('.err-msg').textContent = msg;
    $('err-back').onclick = () => { restoreLoading(); leaveScan(); };
  }
  function restoreLoading() {
    $('loading').innerHTML = '<div class="spinner"></div><p id="loading-text">Carregando IA…</p><div class="bar"><div id="loading-bar"></div></div>';
    $('loading').hidden = true;
  }
  addEventListener('error', e => { if ($('view-scan').classList.contains('active')) showError('Erro inesperado: ' + (e.message || 'desconhecido')); });
  addEventListener('unhandledrejection', e => { if ($('view-scan').classList.contains('active') && !$('loading').hidden) showError(String(e.reason?.message || e.reason)); });

  /* ---------- fluxo de telas ---------- */
  let rafId = 0;
  function setStatus(txt, live) { $('status-text').textContent = txt; $('status').classList.toggle('live', !!live); }
  function setCount(n, pop) {
    const el = $('count'); el.textContent = n;
    if (pop) { el.classList.add('pop'); setTimeout(() => el.classList.remove('pop'), 160); }
  }
  const setInfo = (inFrame) => { $('info').textContent = running ? `No quadro agora: ${inFrame} · pessoas são ignoradas` : ''; };

  async function openScan(m, file) {
    mode = m; resetSession(); show('scan');
    $('hint').textContent = m === 'live' ? 'Aponte para o gado e toque no botão vermelho para começar.' : 'Preparando o vídeo…';
    $('btn-start').hidden = m === 'file';
    restoreLoading(); $('loading').hidden = false;
    try {
      const setText = t => { const el = $('loading-text'); if (el) el.textContent = t; };
      setText(m === 'live' ? 'Carregando IA e câmera…' : 'Abrindo vídeo e carregando IA… vídeos grandes podem levar um pouco');
      await Promise.all([loadModel(), m === 'live' ? startCamera() : openFile(file)]);
      $('loading').hidden = true; setStatus('Pronto', false); drawOverlay();
      if (m === 'file') analyzeFile();
    } catch (e) {
      const msg = e.name === 'NotAllowedError' ? 'Permita o acesso à câmera nas configurações do navegador e tente de novo.'
        : e.name === 'NotFoundError' ? 'Nenhuma câmera encontrada neste aparelho.'
        : (e.message || 'Erro ao iniciar');
      showError(msg);
    }
  }

  function openFile(f) {
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    fileUrl = URL.createObjectURL(f);             // não copia o arquivo para a memória
    video.loop = false; video.muted = true; video.defaultMuted = true; video.setAttribute('playsinline', '');
    video.preload = 'auto'; video.src = fileUrl; video.load();
    return new Promise((res, rej) => {
      let settled = false;
      const ok = () => {
        if (settled || !(video.videoWidth > 0)) return; settled = true; clearTimeout(timer);
        // iPhone/Safari só prepara os quadros depois de um "play": faz um play/pause rápido
        const p = video.play(); let fin = false;
        const back = () => { if (fin) return; fin = true; try { video.pause(); video.currentTime = 0; } catch { } fitCanvas(); res(); };
        if (p && p.then) { p.then(back, back); setTimeout(back, 1500); } else back();
      };
      ['loadedmetadata', 'loadeddata', 'canplay'].forEach(ev => video.addEventListener(ev, ok));
      video.onerror = () => { if (!settled) { settled = true; clearTimeout(timer); rej(new Error('Não consegui abrir este vídeo. Tente outro (de preferência MP4 ou MOV do iPhone).')); } };
      const timer = setTimeout(() => { if (!settled) { settled = true; rej(new Error('O vídeo demorou demais para abrir (mais de 3 minutos). Tente de novo ou use um vídeo mais curto.')); } }, 180000);
      if (video.readyState >= 1) ok();
    });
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
    token++; cancelAnimationFrame(rafId); running = false;
    video.pause();
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    video.srcObject = null;
    if (fileUrl) { URL.revokeObjectURL(fileUrl); fileUrl = null; }
    video.removeAttribute('src');
  }
  function leaveScan() { stopMedia(); $('btn-start').classList.remove('running'); show('home'); renderHistory(); }

  function resetSession() {
    counter.reset(); peak = 0; confSum = 0; confN = 0; lastSnap = ''; lastNow = 0; lastPeople = [];
    setCount(0); setInfo(0); $('progress').hidden = true; $('progress-bar').style.width = '0';
  }

  /* ---------- canvas ---------- */
  function fitCanvas() {
    const r = $('stage').getBoundingClientRect(), dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = r.width * dpr; canvas.height = r.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  addEventListener('resize', () => { if ($('view-scan').classList.contains('active')) { fitCanvas(); drawOverlay(); } });

  // área do vídeo dentro do canvas (object-fit: contain)
  function videoRect() {
    const W = canvas.clientWidth, H = canvas.clientHeight, vw = video.videoWidth || 16, vh = video.videoHeight || 9;
    const s = Math.min(W / vw, H / vh), w = vw * s, h = vh * s;
    return { x: (W - w) / 2, y: (H - h) / 2, w, h };
  }
  function box(g, r, b, col, lw, label, dark) {
    const x = r.x + b.x * r.w, y = r.y + b.y * r.h, w = b.w * r.w, h = b.h * r.h;
    g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, 6); else g.rect(x, y, w, h); g.stroke();
    if (label) { g.font = '700 11px Inter,sans-serif'; const tw = g.measureText(label).width + 8; g.fillStyle = col; g.fillRect(x, y - 16, tw, 16); g.fillStyle = dark || '#10200f'; g.fillText(label, x + 4, y - 4); }
  }
  function drawOverlay() {
    ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    const r = videoRect();
    for (const p of lastPeople) box(ctx, r, p, '#ff6b57', 2, 'pessoa', '#fff');
    for (const t of counter.tracks) {
      if (t.lastSeen !== lastNow) continue;
      box(ctx, r, t.box, t.counted ? '#7ddc8a' : '#ffffff', t.counted ? 2.5 : 1.5, t.counted ? '#' + t.id : '');
    }
  }

  /* ---------- detecção ---------- */
  async function step(now) {
    const r = await detector.detect(video, video.videoWidth, video.videoHeight, { conf: CONF });
    const dets = r.animals;
    lastNow = now; lastPeople = r.people;
    const newly = counter.update(dets, now);
    if (dets.length > peak) { peak = dets.length; lastSnap = snapshot(); }
    dets.forEach(d => { confSum += d.score; confN++; });
    if (newly) { setCount(counter.count, true); navigator.vibrate?.(30); }
    setInfo(dets.length); drawOverlay();
  }

  async function liveLoop(tk) {
    while (running && tk === token) {
      if (video.readyState >= 2) { try { await step(performance.now() - startedAt); } catch (e) { console.warn(e); } }
      await new Promise(r => rafId = requestAnimationFrame(r));
    }
  }

  // espera o quadro do vídeo realmente aparecer depois de "pular" para um instante
  function seekTo(t) {
    return new Promise(res => {
      let done = false; const fin = () => { if (!done) { done = true; res(); } };
      video.addEventListener('seeked', () => { if (video.requestVideoFrameCallback) { video.requestVideoFrameCallback(fin); setTimeout(fin, 500); } else setTimeout(fin, 150); }, { once: true });
      setTimeout(fin, 4000);
      video.currentTime = t;
    });
  }

  async function analyzeFile() {
    const tk = ++token; running = true; startedAt = performance.now();
    setStatus('Analisando', true); $('hint').textContent = 'A IA está contando os animais do vídeo…';
    $('progress').hidden = false;
    const dur = video.duration || 0, t0 = performance.now(); let n = 0;
    try {
      for (let t = 0; t < dur && tk === token; t += STEP) {
        await seekTo(Math.min(t, dur - 0.05));
        if (tk !== token) return;
        await step(t * 1000); n++;
        $('progress-bar').style.width = (t / dur * 100) + '%';
        const left = Math.max(0, Math.round(((performance.now() - t0) / n) * ((dur - t) / STEP) / 1000));
        $('hint').textContent = `Analisando… faltam cerca de ${left}s`;
      }
      if (tk === token) finish(dur * 1000);
    } catch (e) { if (tk === token) showError(e.message || 'Erro ao analisar o vídeo'); }
  }

  function startLive() {
    if (running) return;
    running = true; startedAt = performance.now();
    $('btn-start').classList.add('running'); setStatus('Contando', true);
    $('hint').textContent = 'Toque no botão para finalizar.';
    liveLoop(++token);
  }

  function snapshot() {
    const c = document.createElement('canvas'), s = 480 / (video.videoWidth || 480);
    c.width = 480; c.height = Math.round((video.videoHeight || 270) * s);
    const g = c.getContext('2d'); g.drawImage(video, 0, 0, c.width, c.height);
    const r = { x: 0, y: 0, w: c.width, h: c.height };
    for (const t of counter.tracks) if (t.lastSeen === lastNow) box(g, r, t.box, t.counted ? '#7ddc8a' : '#fff', 2, '');
    for (const p of lastPeople) box(g, r, p, '#ff6b57', 2, '');
    return c.toDataURL('image/jpeg', 0.6);
  }

  function finish(durMs) {
    if (!lastSnap) lastSnap = snapshot();
    session = {
      total: counter.count, date: Date.now(), mode, durMs: durMs ?? (performance.now() - startedAt), peak,
      conf: confN ? confSum / confN : 0, events: counter.events.map(e => e.t), snap: lastSnap, note: ''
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
    await openScan('file', f);
  };
  $('btn-back').onclick = leaveScan;
  $('btn-start').onclick = () => { if (!running) startLive(); else finish(); };
  video.addEventListener('loadedmetadata', () => { fitCanvas(); });

  /* ---------- PWA ---------- */
  let deferred;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('btn-install').hidden = false; });
  $('btn-install').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('btn-install').hidden = true; };
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { }));

  renderHistory();
  // baixa a IA em segundo plano assim que o app abre, para o 1º uso ser rápido
  setTimeout(() => loadModel().catch(() => { }), 1500);
})();

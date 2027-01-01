(() => {
  const $ = id => document.getElementById(id), el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const video = $('video'), canvas = $('overlay'), ctx = canvas.getContext('2d'), grab = document.createElement('canvas'), gx = grab.getContext('2d');
  const VERSION = '20';
  const STEP = 0.2;                      // analisa 5 quadros por segundo (calibrado com gado em movimento)
  let picking = null, shown = [], lot = null, view = 'home', backTo = 'home', gid = null, filter = null;   // gid = lote aberto
  const toast = m => { const t = $('toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 2800); };
  function show(v) {
    view = v; for (const n of ['welcome', 'home', 'new', 'groups', 'group', 'history', 'scan', 'report']) $('view-' + n).classList.toggle('active', n === v);
    document.body.className = v === 'scan' || v === 'report' || v === 'welcome' ? v : ''; if (v !== 'scan' && v !== 'report') backTo = v; picking = null; document.querySelectorAll('.nav [data-nav]').forEach(b => b.classList.toggle('on', b.dataset.nav === (v === 'group' ? 'groups' : v)));
    document.querySelector('meta[name=theme-color]').content = v === 'scan' ? '#000000' : v === 'welcome' ? '#12150f' : '#eef0ea'; scrollTo(0, 0);
    if (['home', 'history', 'groups', 'group'].includes(v)) renderLots(); if (v === 'new') renderNew();
  }
  document.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => show(b.dataset.nav));

  /* ---------- IA (worker) ---------- */
  const AI = (() => {
    let w, ready, resolve, reject, progress = 0; const api = { ms: 0, busy: false, onresult: null, ondone: null, onerror: null };
    api.load = () => ready ||= new Promise((res, rej) => {
      resolve = res; reject = rej;
      if (typeof OffscreenCanvas === 'undefined' || typeof Worker === 'undefined') return rej(new Error('Este navegador é antigo para a IA. Atualize o celular (iPhone: iOS 16.4 ou mais novo).'));
      w = new Worker('ai-worker.js'); w.onerror = e => { e.preventDefault?.(); fail('A IA não abriu: ' + (e.message || 'verifique a internet')); };
      w.onmessage = ({ data: m }) => {
        if (m.type === 'progress') { progress = m.p; paint(); }
        else if (m.type === 'ready') { api.ms = m.ms; api.threads = m.threads; progress = 1; api.ok = true; paint(); resolve(); }
        else if (m.sid && m.sid !== sid) return;
        else if (m.type === 'result') { api.busy = false; api.ms = api.ms * .8 + m.ms * .2; api.onresult?.(m); }
        else if (m.type === 'closing') api.onclosing?.(m); else if (m.type === 'done') api.ondone?.(m);
        else if (m.type === 'error') { api.busy = false; if (m.stage === 'init') fail(/fetch|network|load/i.test(m.message) ? 'Não consegui baixar a IA. Verifique a internet.' : m.message); else api.onerror?.(m); }
      };
      w.postMessage({ type: 'init' });
    });
    function fail(msg) { w?.terminate(); reject(new Error(msg)); ready = null; $('ai-state').textContent = ''; }
    function paint() { const p = Math.round(progress * 100); $('ai-state').textContent = api.ok ? 'IA pronta. Conta mesmo sem internet.' : `Baixando a IA (só na primeira vez): ${p}%`; const n = document.querySelector('.load-num'); if (n) { n.textContent = p + '%'; document.querySelector('.load-bar i').style.width = p + '%'; } }
    api.paint = paint; api.send = (m, tr) => w.postMessage(m, tr || []);
    return api;
  })();

  /* ---------- carregamento e erros ---------- */
  function loading(text) { const l = $('loading'); l.innerHTML = '<span class="load-num">0%</span><div class="load-bar"><i></i></div>'; l.append(el('p', '', text)); l.hidden = false; const b = el('button', 'link', 'Cancelar'); b.style.color = '#fff'; b.style.textAlign = 'left'; b.onclick = leaveScan; l.append(b); AI.paint(); }
  function showError(msg) { stopMedia(); const l = $('loading'); l.replaceChildren(el('p', 'err-title', 'Não deu para continuar')); const p = el('p', 'err-msg', msg), b = el('button', 'btn', 'Voltar'); b.id = 'err-back'; b.onclick = leaveScan; l.append(p, b); l.hidden = false; }

  /* ---------- sessão ---------- */
  const CAM_REST = 10 * 60e3;
  let sid = 0, run = null, stream = null, fileUrl = null, wake = null, audio = null;
  const S = () => Store.settings();
  function tick() { const s = S(); if (s.vibrate) navigator.vibrate?.(25); if (!s.sound || !audio) return; const t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = 1150; o.type = 'triangle'; g.gain.setValueAtTime(.16, t); g.gain.exponentialRampToValueAtTime(.001, t + .09); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + .1); }
  const setCount = n => { $('count').textContent = n; };
  const hint = (t, warn) => { $('hint').textContent = t; $('hint').classList.toggle('warn', !!warn); };

  function begin(mode) {
    run = { group: Store.groups().find(g => g.id === S().gid), sid: ++sid, mode, on: false, tracks: new Map(), fresh: new Map(), people: [], extra: 0, count: 0, next: 0, t0: 0, last: null, finishing: false };
    setCount(0); $('info').textContent = mode === 'live' ? 'Aponte para os animais' : 'Preparando'; $('info-main').textContent = { auto: 'animais', bovino: 'cabeças', equino: 'cavalos', ovino: 'carneiros', caprino: 'cabras', ave: 'aves' }[S().target]; $('scrub').hidden = mode === 'live'; $('scrub-bar').style.transform = 'scaleX(0)'; $('scrub-ticks').replaceChildren();
    $('btn-start').classList.toggle('running', mode === 'file'); $('btn-start').setAttribute('aria-label', mode === 'live' ? 'Começar a contar' : 'Terminar agora'); $('btn-torch').hidden = true; hint('');
    try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch { }
  }
  async function openScan(mode, file) {
    begin(mode); show('scan'); loading(mode === 'live' ? 'Abrindo a câmera e preparando a IA' : 'Abrindo o vídeo e preparando a IA'); const me = run;
    try {
      await Promise.all([AI.load(), mode === 'live' ? startCamera() : openFile(file)]);
      if (run !== me) return; $('loading').hidden = true; fit(); requestAnimationFrame(draw); lockScreen();
      if (mode === 'file') startFile(); else hint('Celular parado e alto. Toque no vermelho para contar.');
    } catch (e) {
      if (run !== me) return;
      showError(e.name === 'NotAllowedError' ? 'A câmera está bloqueada. Libere a câmera para este site nos ajustes do navegador e tente de novo.' : e.name === 'NotFoundError' ? 'Nenhuma câmera encontrada neste aparelho.' : e.message || 'Erro ao iniciar');
    }
  }
  function openFile(f) {
    fileUrl = URL.createObjectURL(f); video.muted = true; video.defaultMuted = true; video.loop = false; video.preload = 'auto'; video.src = fileUrl; video.load();
    return new Promise((res, rej) => {
      let done = false; const evs = ['loadedmetadata', 'loadeddata', 'canplay'];
      const end = (fn, a) => { if (done) return; done = true; clearTimeout(tm); evs.forEach(e => video.removeEventListener(e, ok)); video.onerror = null; fn(a); };
      const ok = () => {
        if (!(video.videoWidth > 0)) return; if (video.duration !== Infinity) return end(res);
        if (ok.asked) return; ok.asked = true; video.addEventListener('durationchange', () => { if (video.duration !== Infinity) { video.currentTime = 0; end(res); } }); video.currentTime = 1e7;   // vídeo gravado sem duração no arquivo
      }; evs.forEach(e => video.addEventListener(e, ok));
      video.onerror = () => end(rej, new Error('Não consegui abrir este vídeo. Use um vídeo MP4 ou gravado pelo próprio celular.'));
      const tm = setTimeout(() => end(rej, new Error('O vídeo demorou demais para abrir. Tente de novo ou use um trecho mais curto.')), 180000); ok();
    });
  }
  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('A câmera só funciona em endereço seguro (https).');
    clearTimeout(camOff); const me = run, old = cam?.getVideoTracks()[0], ok = old && old.readyState === 'live' && !old.muted; if (!ok) freeCamera();
    const s = ok ? cam : await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    cam = s; if (run !== me) { restCamera(); return; }
    stream = s; video.srcObject = s; await video.play(); const tr = s.getVideoTracks()[0]; if (tr.getCapabilities?.().torch) { $('btn-torch').hidden = false; let on = false; $('btn-torch').onclick = () => tr.applyConstraints({ advanced: [{ torch: on = !on }] }).catch(() => { }); }
  }
  async function lockScreen() { try { wake = await navigator.wakeLock?.request('screen'); } catch { } }
  /* O iPhone pede permissão a cada vez que a câmera é ligada. Por isso ela fica pronta por alguns minutos entre uma contagem e outra. */
  let cam = null, camOff = 0;
  function freeCamera() { clearTimeout(camOff); cam?.getTracks().forEach(t => t.stop()); cam = null; }
  function restCamera() { clearTimeout(camOff); if (cam) camOff = setTimeout(freeCamera, CAM_REST); }
  addEventListener('pagehide', e => { if (!e.persisted) freeCamera(); });
  function stopMedia() { run = null; video.pause(); video.onended = null; if (stream) { const t = stream.getVideoTracks()[0]; if (t?.getCapabilities?.().torch) t.applyConstraints({ advanced: [{ torch: false }] }).catch(() => { }); restCamera(); } stream = null; video.srcObject = null; video.removeAttribute('src'); video.load(); if (fileUrl) URL.revokeObjectURL(fileUrl); fileUrl = null; wake?.release?.().catch(() => { }); wake = null; }
  function leaveScan() { stopMedia(); $('loading').hidden = true; show('new'); }

  /* envia o quadro atual para a IA (reduzido: lado menor até 720) */
  async function sendFrame(t) {
    const me = run, W = video.videoWidth, H = video.videoHeight; if (!W || AI.busy) return; AI.busy = true;
    try { const k = Math.min(1, 1080 / Math.min(W, H)), w = Math.round(W * k), h = Math.round(H * k); if (grab.width !== w || grab.height !== h) { grab.width = w; grab.height = h; } gx.drawImage(video, 0, 0, w, h); const bmp = await createImageBitmap(grab); if (run !== me) { bmp.close(); AI.busy = false; return; } AI.send({ type: 'frame', bmp, t, sid: me.sid }, [bmp]); }
    catch (e) { AI.busy = false; console.warn(e); }
  }
  AI.onresult = m => {
    if (!run || !run.on && !run.finishing) return; const now = performance.now(), T = new Map();
    for (const k of m.tracks) { const p = run.tracks.get(k.key); T.set(k.key, { ...k, at: now, dx: p ? p.sx : k.x, dy: p ? p.sy : k.y, dw: p ? p.sw : k.w, dh: p ? p.sh : k.h, sx: p ? p.sx : k.x, sy: p ? p.sy : k.y, sw: p ? p.sw : k.w, sh: p ? p.sh : k.h }); }
    for (const id of m.added) run.fresh.set(id, now);   // cada número pertence a um só animal: quem some e reaparece leva ✓, para o número não ir parar em outro
    run.tracks = T; run.people = m.people; run.count = m.count;
    if (m.added.length) { setCount(run.count + run.extra); const c = $('count').parentNode; c.classList.remove('hit'); void c.offsetWidth; c.classList.add('hit'); tick(); if (run.mode === 'file' && video.duration) for (const _ of m.added) { const i = el('i'); i.style.left = m.t / 10 / video.duration + '%'; $('scrub-ticks').append(i); } }
    if (m.say && S().target === 'auto') $('info-main').textContent = { bovino: 'cabeças de gado', equino: 'cavalos', ovino: 'carneiros', caprino: 'cabras', ave: 'aves' }[m.say] || 'animais';
    $('info').textContent = m.tracks.some(k => k.counted) ? `${m.inFrame} na tela, ✓ já contado` : `${m.inFrame} na tela agora`;
    // orientação ao vivo
    run.calm = (run.calm || 0) * .8 + m.move * .2;
    if (run.mode === 'live') m.lum < 45 ? hint('Está escuro. Chegue mais luz ou ligue a lanterna.', true) : run.calm > .035 ? hint('Câmera mexendo demais. Segure firme.', true) : m.inFrame > 14 ? hint('Muito amontoado. Deixe passar aos poucos.', true) : m.inFrame === 0 ? hint('Procurando animais') : hint('Contando');
    if (run.mode === 'file') pump();
  };
  AI.onerror = m => { console.warn(m); if (!run) return; if (m.stage === 'finish') return showError('A IA falhou ao fechar a contagem. Tente de novo.'); run.fails = (run.fails || 0) + 1; if (run.fails > 5) showError('A IA parou de responder neste aparelho. Feche outros aplicativos e tente de novo.'); else if (run.mode === 'file') pump(); };

  /* ---------- vídeo enviado: para sempre nos mesmos instantes (0,2 em 0,2 s), então o mesmo vídeo dá o mesmo número.
     Se o aparelho não conseguir pular para um instante, toca o vídeo e analisa junto. ---------- */
  function startFile() {
    run.on = true; AI.send({ type: 'reset', sid: run.sid, target: S().target, level: Learn.level(Store.memory().lots, run.mode), live: run.mode === 'live' }); AI.busy = false; run.next = 0; hint('Contando');
    run.wall = performance.now(); run.seen = run.wall; seekMode();
  }
  function playMode() {
    run.rate = Math.max(.5, Math.min(3, (STEP * 1000) / Math.max(40, AI.ms * 1.25))); video.playbackRate = run.rate;
    video.onended = () => { if (run) { run.ended = true; pump(); } };
    play(); watch(); run.seen = performance.now(); checkStall(run);
  }
  function play() { const p = video.play(); p?.catch(e => { if (run && e.name === 'NotAllowedError') seekMode(); }); }
  function watch() {
    const me = run, cb = () => { if (run !== me || me.seek) return; onVideoFrame(); arm(); };
    const arm = () => video.requestVideoFrameCallback ? video.requestVideoFrameCallback(cb) : requestAnimationFrame(cb); arm();
  }
  function onVideoFrame() {
    if (!run?.on || run.finishing) return; const t = video.currentTime; if (video.duration) $('scrub-bar').style.transform = `scaleX(${t / video.duration})`;
    if (t + .001 < run.next) return;
    if (AI.busy) { if (!video.paused) { video.pause(); run.held = true; run.holds = (run.holds || 0) + 1; run.rate = Math.max(.4, run.rate * .93); } return; }
    run.next = Math.max(run.next + STEP, t + STEP * .5); run.seen = performance.now(); sendFrame(t * 1000);
  }
  function pump() {
    if (!run || run.mode !== 'file' || run.finishing || run.seek) return;
    if (run.ended) { if (!AI.busy) run.next < video.duration - 1.5 ? seekMode() : finish(); return; }   // "acabou" sem ter mostrado tudo: vai quadro a quadro
    if (run.held) { run.held = false; onVideoFrame(); video.playbackRate = run.rate; play(); } else if (run.rate < 3 && AI.ms < STEP * 700 / run.rate) { run.rate = Math.min(3, run.rate * 1.02); video.playbackRate = run.rate; }
    const left = Math.max(0, Math.round((video.duration - video.currentTime) * (performance.now() - run.wall) / 1000 / Math.max(.5, video.currentTime))); if (video.currentTime > 2) hint(left > 1 ? `Contando, faltam ${left} s` : 'Fechando a conta');
  }
  // vigia do modo tocando: 5 s sem analisar nenhum quadro (com a tela aberta) = volta a avançar quadro a quadro
  function checkStall(me) { if (run !== me || !me.on || me.seek) return; const n = performance.now(); if (document.hidden || AI.busy) me.seen = n; else if (n - me.seen > 5000) return seekMode(); setTimeout(checkStall, 1000, me); }
  async function seekMode() {
    if (!run || run.seek) return; const me = run; me.seek = true; video.pause(); let miss = 0;
    // + 0,01 s: longe da divisa entre dois quadros, para cair sempre no mesmo
    for (let t = me.next; t < video.duration - .02 && run === me && !me.finishing; t += STEP) {
      const ok = await new Promise(r => { let d = 0; const f = v => { if (!d) { d = 1; video.removeEventListener('seeked', on); r(v); } }, on = () => { video.requestVideoFrameCallback?.(() => f(true)); setTimeout(f, 90, true); }; video.addEventListener('seeked', on); setTimeout(f, 3000, false); video.currentTime = t + .01; });
      while (AI.busy && run === me) await new Promise(r => setTimeout(r, 5)); if (run !== me) return; me.next = t;
      if (!ok && ++miss > 2 && !me.played) { me.played = true; me.seek = false; return playMode(); } if (ok) miss = 0;
      $('scrub-bar').style.transform = `scaleX(${t / video.duration})`; await sendFrame(t * 1000);
      const left = Math.round((video.duration - t) * (performance.now() - me.wall) / 1000 / Math.max(.5, t)); hint(t < 2 ? 'Contando' : left > 1 ? `Contando, faltam ${left} s` : 'Fechando a conta');
    }
    while (AI.busy && run === me) await new Promise(r => setTimeout(r, 15)); if (run === me) finish();
  }

  /* ---------- gravação do vídeo ao vivo ---------- */
  let clip = null;   // {id, blob, ext} da última contagem ao vivo; fica na memória até outra contagem
  function startRec(r) {
    clip = null; if (!S().record || typeof MediaRecorder === 'undefined' || !stream) return;
    try {
      const type = ['video/mp4;codecs=avc1.42E01F', 'video/mp4', 'video/webm;codecs=vp8', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) || '';
      const rec = new MediaRecorder(stream, { ...(type && { mimeType: type }), videoBitsPerSecond: 4e6 }), parts = []; r.rec = rec;
      r.recDone = new Promise(res => { rec.ondataavailable = e => { if (e.data.size) parts.push(e.data); }; rec.onerror = () => res(null); rec.onstop = () => { const t = (rec.mimeType || type || 'video/mp4').split(';')[0]; res(parts.length ? { blob: new Blob(parts, { type: t }), ext: t.includes('mp4') ? 'mp4' : 'webm' } : null); }; });
      rec.start(1000);
    } catch (e) { console.warn('sem gravação', e); r.rec = null; }
  }
  function stopRec(r) { try { if (r.rec && r.rec.state !== 'inactive') r.rec.stop(); } catch { } }
  function paintClip() { const on = clip && lot && clip.id === lot.id; $('r-video').hidden = !on; if (on) $('r-video-info').textContent = `${(clip.blob.size / 1048576).toFixed(1).replace('.', ',')} MB. ${ios ? 'Toque e escolha "Salvar Vídeo" para ir à galeria.' : 'Salve antes de fechar o app.'}`; }
  $('r-video-save').onclick = async () => { const r = await Report.share(clip.blob, `tucurascan-${new Date(lot.date).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${clip.ext}`); if (r) toast('Vídeo salvo em Downloads'); };

  /* ---------- ao vivo ---------- */
  async function startLive() {
    run.on = true; run.t0 = performance.now(); AI.send({ type: 'reset', sid: run.sid, target: S().target, level: Learn.level(Store.memory().lots, run.mode), live: run.mode === 'live' }); AI.busy = false; $('btn-start').classList.add('running'); $('btn-start').setAttribute('aria-label', 'Terminar contagem'); const me = run; startRec(me); let last = -1e9;
    (function loop() { if (run !== me || !me.on) return; const n = performance.now(); if (!AI.busy && n - last >= STEP * 1000 - 8 && video.readyState >= 2) { last = n; sendFrame(n - me.t0); } requestAnimationFrame(loop); })();
  }
  function finish() { if (!run || run.finishing) return; run.finishing = true; run.on = false; run.info = [video.videoWidth, video.videoHeight, video.duration]; run.dur = run.mode === 'file' ? video.currentTime * 1000 : performance.now() - run.t0; stopRec(run); video.pause(); hint('Fechando a conta'); AI.send({ type: 'finish', sid: run.sid }); }
  AI.onclosing = m => { if (run?.finishing) hint(m.wait ? 'Baixando a IA que reconhece o animal' : `Identificando os animais ${Math.round(m.p * 100)}%`); };
  AI.ondone = async m => {
    if (!run) return; const r = run; lot = { id: 'l' + Date.now(), date: Date.now(), mode: r.mode, target: S().target, durMs: r.dur, gid: r.group?.id || null, lot: r.group?.name || '', note: '', expected: r.group?.expected || null, extra: r.extra, animals: m.animals, events: m.events.map(e => e.t), low: m.low, high: m.high, diag: JSON.stringify({ versao: VERSION, ua: navigator.userAgent, iso: self.crossOriginIsolated === true, modo: r.mode, alvo: S().target, nivel: Learn.level(Store.memory().lots, r.mode), total: m.count, faixa: [m.low, m.high], video: r.info, quadroAQuadro: !!r.seek, pausas: r.holds || 0, ...m.diag }), doubtful: m.doubtful, peak: m.peak, quality: m.quality };
    if (r.recDone) { const c = await Promise.race([r.recDone, new Promise(k => setTimeout(k, 4000))]); if (run !== r) return; if (c) clip = { ...c, id: lot.id }; }
    stopMedia(); openReport(lot); try { await Store.save(lot); navigator.storage?.persist?.(); } catch { toast('Sem espaço para guardar no aparelho'); }
  };

  /* ---------- desenho: cada animal contado leva seu brinco ---------- */
  function fit() { const r = $('stage').getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2); canvas.width = r.width * d; canvas.height = r.height * d; ctx.setTransform(d, 0, 0, d, 0, 0); }
  addEventListener('resize', () => { if (view === 'scan') fit(); });
  function draw() {
    if (!run) return; requestAnimationFrame(draw); const W = canvas.clientWidth, H = canvas.clientHeight, vw = video.videoWidth || 9, vh = video.videoHeight || 16, s = Math.min(W / vw, H / vh), w = vw * s, h = vh * s, ox = (W - w) / 2, oy = (H - h) / 2, now = performance.now(); ctx.clearRect(0, 0, W, H);
    for (const k of run.tracks.values()) {
      const e = .28; k.sx += (k.x - k.sx) * e; k.sy += (k.y - k.sy) * e; k.sw += (k.w - k.sw) * e; k.sh += (k.h - k.sh) * e; const x = ox + k.sx * w, y = oy + k.sy * h, bw = k.sw * w, bh = k.sh * h, c = Math.min(14, bw * .25, bh * .25);
      ctx.lineWidth = 2.5; ctx.strokeStyle = !k.counted ? '#ffffffb0' : now - (run.fresh.get(k.id) ?? -1e9) < 1200 ? '#ffc400' : '#2fc065'; ctx.beginPath();
      for (const [a, b, i, j] of [[x, y, 1, 1], [x + bw, y, -1, 1], [x, y + bh, 1, -1], [x + bw, y + bh, -1, -1]]) { ctx.moveTo(a + i * c, b); ctx.lineTo(a, b); ctx.lineTo(a, b + j * c); } ctx.stroke();
      if (!k.counted) continue; const age = now - (run.fresh.get(k.id) ?? -1e9), pop = 1 + Math.max(0, 1 - age / 260) * .7, hot = age < 1200, t = k.back ? '✓' : hot ? String(k.id) : k.id + ' ✓', bg = hot && !k.back ? '#ffc400' : '#1f9d4d'; ctx.save(); ctx.translate(x + bw / 2, y + 2); ctx.scale(pop, pop); ctx.font = '800 14px Archivo,sans-serif'; const tw = Math.max(22, ctx.measureText(t).width + 10);
      ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(0, -21, 5, Math.PI, 0); ctx.rect(-5, -21, 10, 5); ctx.rect(-tw / 2, -17, tw, 18); ctx.fill(); ctx.fillStyle = '#12150f'; ctx.beginPath(); ctx.arc(0, -20.5, 1.8, 0, 7); ctx.fill(); ctx.textAlign = 'center'; ctx.fillStyle = hot && !k.back ? '#12150f' : '#fff'; ctx.fillText(t, 0, -3); ctx.restore();
    }
    ctx.font = '600 12px Archivo,sans-serif'; ctx.textAlign = 'left'; for (const p of run.people) { ctx.fillStyle = '#000a'; ctx.fillRect(ox + p.x * w, oy + p.y * h - 18, 106, 17); ctx.fillStyle = '#fff'; ctx.fillText('pessoa, não conta', ox + p.x * w + 5, oy + p.y * h - 5); }
  }

  /* ---------- relatório ---------- */
  let urls = []; const url = b => { const u = URL.createObjectURL(b); urls.push(u); return u; };
  /** Foto grande com o número de cada animal que aparece nela. */
  function photo(a, always) {
    const f = el('div', 'big-ph'), i = el('img'); i.src = url(a.blob); i.alt = 'Foto do animal ' + a.n; f.append(i); const off = new Set(lot.animals.filter(x => x.off).map(x => x.n)), M = (a.marks || []).filter(m => !off.has(m[0]) || m[0] === a.n);
    if (M.length > 1 || always) for (const [n, x, y, w, h] of M) { const x0 = Math.max(0, x), y0 = Math.max(0, y), m = el('i', n === a.n ? 'me' : ''); m.style.cssText = `left:${x0 * 100}%;top:${y0 * 100}%;width:${(Math.min(1, x + w) - x0) * 100}%;height:${(Math.min(1, y + h) - y0) * 100}%`; m.append(el('b', '', n)); f.append(m); }
    return f;
  }
  let brush = null;
  /** A pessoa corrige o bicho do lote inteiro com um toque. */
  function paintSpecies() { const s = seg([['bovino', 'Gado'], ['equino', 'Cavalo'], ['ovino', 'Carneiro'], ['caprino', 'Cabra'], ['ave', 'Aves']], lot.animals.length ? Report.main(lot) : null, v => { for (const a of lot.animals) if (a.species !== v) { a.species = v; a.cat = a.guess = null; if (v !== 'bovino') a.size = 'adulto'; } brush = null; paintBrush(); paintReport(); save(); }); s.id = 'r-species'; $('r-species').replaceWith(s); $('r-species-box').hidden = !lot.animals.length; }
  function paintBrush() { const s = seg([[null, 'Ver foto'], ...Report.CATS[Report.main(lot)]], brush, v => { brush = v; }); s.id = 'r-seg'; $('r-seg').replaceWith(s); }
  $('r-rest').onclick = () => { for (const a of lot.animals) if (unmarked(a)) a.cat = restCat()[0]; paintReport(); save(); };
  /* triagem: a IA não enxerga o úbere com segurança; quem decide é a pessoa, olhando a foto grande */
  $('r-sort').onclick = () => {
    const Q = lot.animals.filter(a => !a.off && a.species === 'bovino' && !a.cat); let i = 0;
    const next = () => { const a = Q[i]; if (!a) { closeSheet(); toast('Todos separados'); return; }
      sheet('Tem úbere?', b => { b.append(el('p', 'muted', `Animal ${a.n}, falta${Q.length - i > 1 ? 'm' : ''} ${Q.length - i}`)); if (a.blob) b.append(photo(a)); else b.append(el('p', 'muted', 'Sem foto deste animal.'));
        const g = el('div', 'pair'), bt = (t, c, main) => { const x = el('button', 'btn' + (main ? ' primary' : ''), t); x.onclick = () => { if (c) { a.cat = c; paintReport(); save(); } i++; next(); }; g.append(x); };
        bt('Tem: vaca', 'vaca', 1); bt('Não tem: boi', 'boi', 1); bt('É bezerro' + (a.size === 'bezerro' ? ' (IA acha)' : ''), 'bezerro'); bt('Não dá para ver', null); b.append(g); }); }; next(); };
  const restCat = () => Report.CATS[Report.main(lot)][0], unmarked = a => !a.off && a.species === Report.main(lot) && !a.cat && !(a.species === 'bovino' && a.size === 'bezerro');
  /* conferir fotos em dúvida e ensinar a IA */
  const YOUNG = { bovino: 'bezerro', equino: 'potro', ovino: 'cordeiro', caprino: 'cabrito', ave: 'pinto' }, twinOf = a => lot.animals.find(x => x.twin === a.n);
  const doubts = () => { const m = Learn.model(Store.memory()); return lot.animals.filter(a => a.f && !a.twin && !a.ans && !a.off).map(a => { const p = Learn.suspect(a.f, m); return [a, Math.max(p.dois, p.rep * 1.15)]; }).filter(x => x[1] >= (lot.animals.length <= 12 ? .28 : .4)).sort((a, b) => b[1] - a[1]).map(x => x[0]); };
  const dropTwin = a => { const t = twinOf(a); if (t) lot.animals.splice(lot.animals.indexOf(t), 1); };
  /** Resposta sobre uma foto: 'um', 'dois' (young = o segundo é filhote) ou 'rep' (repetido, sai da conta). */
  function answer(a, ans, young) {
    dropTwin(a); a.ans = ans; a.off = ans === 'rep';
    if (ans === 'dois') lot.animals.splice(lot.animals.indexOf(a) + 1, 0, { n: a.n + 'b', twin: a.n, at: a.at, blob: a.blob, species: a.species, size: young ? 'bezerro' : 'adulto', cat: young ? YOUNG[a.species] || null : null, coat: a.coat });
    paintAlbum(); paintReport(); save();
  }
  function paintTeach() {
    const D = doubts(), can = lot.animals.some(a => a.f), t = Store.total(lot), same = lot.taught === t; $('r-teach').hidden = !can; if (!can) return;
    $('r-review').hidden = !D.length; $('r-review').textContent = D.length > 1 ? `Conferir ${D.length} fotos` : 'Conferir 1 foto'; $('r-ok').disabled = same; $('r-ok').textContent = same ? `A IA aprendeu com os ${t}` : `O certo é ${t}: ensinar a IA`;
    $('r-teach-t').textContent = D.length ? 'Nestas fotos pode haver dois animais juntos ou um repetido. Você responde e a IA aprende.' : same ? 'Se corrigir mais alguma coisa, ensine de novo.' : 'Corrija o que estiver errado e confirme o total. A próxima conta usa o que você ensinou.';
  }
  $('r-review').onclick = () => { const Q = doubts(); let i = 0;
    const next = () => { const a = Q[i]; if (!a) return sheet('Conferido', b => { b.append(el('p', 'muted', `O total ficou em ${Store.total(lot)}. Se esse é o número certo do lote, confirme para a IA aprender. Se ainda não é, corrija nas fotos ou no + e −.`)); const g = el('div', 'pair'), y = el('button', 'btn primary', 'Está certo'), n = el('button', 'btn', 'Ainda não'); y.onclick = () => { closeSheet(); teach(); }; n.onclick = closeSheet; g.append(y, n); b.append(g); });
      sheet('Quantos animais aqui?', b => { b.append(el('p', 'muted', `Foto ${i + 1} de ${Q.length}. Olhe só dentro do quadro amarelo. Quem já tem número já foi contado.`)); if (a.blob) b.append(photo(a, true)); else b.append(el('p', 'muted', 'Sem foto deste animal.'));
        const g = el('div', 'pair'), bt = (t, f, main) => { const x = el('button', 'btn' + (main ? ' primary' : ''), t); x.onclick = () => { f?.(); i++; next(); }; g.append(x); };
        bt('1 animal', () => answer(a, 'um'), 1); bt(a.species === 'bovino' ? 'Vaca e bezerro' : '2, um filhote', () => answer(a, 'dois', true), 1); bt('2 adultos', () => answer(a, 'dois', false)); bt('Repetido, tirar', () => answer(a, 'rep')); b.append(g); const s = el('button', 'link', 'Não sei'); s.style.cssText = 'display:block;margin:14px auto 0'; s.onclick = () => { i++; next(); }; b.append(s); }); }; next(); };
  let teaching = false;
  async function teach() {
    if (teaching) return; teaching = true; const l = lot, total = Store.total(l), twins = l.animals.filter(a => a.twin && !a.off).length; $('r-ok').disabled = true; $('r-ok').textContent = 'Aprendendo';
    try {
      let frames = null; try { frames = JSON.parse(l.diag).frames; } catch { }
      // o vaca-com-bezerro numa caixa só não é erro de rigor: fica fora desta parte e vai para a das fotos
      const counts = !frames?.length ? null : await new Promise((ok, no) => { const w = new Worker('ai-worker.js'), end = f => v => { clearTimeout(t); w.terminate(); f(v); }, t = setTimeout(() => end(no)(new Error('demorou')), 60000); w.onmessage = e => e.data.type === 'learned' ? end(ok)(e.data.counts) : e.data.type === 'error' && end(no)(new Error(e.data.message)); w.onerror = () => end(no)(new Error('falhou')); w.postMessage({ type: 'learn', id: l.id, target: l.target || 'auto', frames }); });
      Store.setMemory(Learn.teach(Store.memory(), { id: l.id, mode: l.mode, want: Math.max(0, total - twins), counts, samples: l.animals.filter(a => a.f && a.ans).map(a => ({ f: a.f, a: a.ans })) }));
      l.taught = total; await Store.save(l).catch(() => { }); toast('A IA aprendeu com esta contagem');
    } catch (e) { console.warn(e); toast('Não consegui ensinar agora. Tente de novo.'); }
    teaching = false; if (lot === l) paintTeach();
  }
  $('r-ok').onclick = teach;
  let saveT; const save = () => { clearTimeout(saveT); const l = lot; saveT = setTimeout(() => Store.save(l).catch(() => { }), 250); };
  function openReport(l) {
    lot = l; urls.forEach(URL.revokeObjectURL); urls = []; $('r-date').textContent = Report.fmtDate(l.date); $('r-dur').textContent = l.durMs ? (l.mode === 'live' ? 'ao vivo, ' : 'vídeo, ') + Report.fmtDur(l.durMs) : ''; $('r-lot').value = l.lot; $('r-note').value = l.note; $('r-expected').value = l.expected ?? '';
    paintAlbum(); paintClip(); $('r-diag').hidden = !l.diag; $('r-range').hidden = !(l.high > l.low); $('r-range').textContent = `Margem desta filmagem: de ${l.low} a ${l.high}.`; brush = null; paintBrush(); $('r-brush').hidden = !l.animals.length; quality(l); chart(l); paintReport(); show('report');
  }
  function paintAlbum() {
    const A = $('r-album'); A.replaceChildren(); lot.animals.forEach(a => { const b = el('button'); if (a.blob) { const i = el('img'); i.src = url(a.blob); i.alt = ''; b.append(i); } b.append(el('em', '', a.n)); b.setAttribute('aria-label', 'Animal ' + a.n); b._a = a; b.onclick = () => { if (!brush) return animalSheet(a); a.species = Report.main(lot); a.cat = a.cat === brush ? null : brush; navigator.vibrate?.(10); paintReport(); save(); }; A.append(b); });
  }
  function paintReport() {
    paintTeach(); paintSpecies();
    const l = lot, t = Store.total(l), on = l.animals.filter(a => !a.off).length; $('r-total').textContent = t; $('r-total').classList.toggle('n4', t > 999); $('r-adj').textContent = l.extra ? `${on} pela IA, ${l.extra > 0 ? '+' : '−'}${Math.abs(l.extra)} na mão` : Report.unit(l);
    $('r-album-n').textContent = l.animals.length ? `${on} de ${l.animals.length}` : 'sem fotos';
    for (const b of $('r-album').children) { b.classList.toggle('off', !!b._a.off); b.querySelector('small')?.remove(); const a = b._a, sug = a.size === 'bezerro' || a.size === 'filhote' ? YOUNG[a.species] + '?' : a.species !== Report.main(l) ? { bovino: 'boi?', equino: 'cavalo?', ovino: 'carneiro?', caprino: 'cabra?', ave: 'ave?' }[a.species] : '', tag = a.cat ? Report.catName(a.cat).toLowerCase() : sug; if (tag) b.append(el('small', a.cat ? '' : 'ai', tag)); }
    const o = $('r-diff'), d = t - l.expected; o.className = ''; o.textContent = ''; if (l.expected) { o.className = d ? 'bad' : 'ok'; o.textContent = d < 0 ? `Faltam ${-d}. Confira as fotos e conte de novo se precisar.` : d > 0 ? `Sobram ${d}. Procure animal repetido nas fotos.` : 'Confere com o esperado.'; }
    const act = l.animals.filter(a => !a.off && a.species === 'bovino'), sug = act.filter(a => !a.cat && a.size === 'bezerro').length, left = l.animals.filter(unmarked).length, noun = { bovino: 'vaca de boi', ave: 'galinha de galo', equino: 'cavalo de égua', ovino: 'ovelha de carneiro', caprino: 'cabra de bode' }[Report.main(l)];
    $('r-sort').hidden = !act.some(a => !a.cat); $('r-rest').hidden = !left; $('r-rest').textContent = `Marcar o resto como ${restCat()[1].toLowerCase()} (${left})`;
    $('r-kinds-note').textContent = sug ? `A IA sugeriu ${sug} ${sug > 1 ? 'bezerros' : 'bezerro'} pelo tamanho. Pode ter mais: confira nas fotos.` : l.animals.some(a => !a.off && a.guess && a.cat === a.guess) ? 'A IA separou pela foto. Confira e corrija se precisar.' : left ? `A IA não separa ${noun}. Marque nas fotos abaixo.` : 'Marcado nas fotos.';
    const K = $('r-kinds'), k = Report.kinds(l), mx = Math.max(1, ...Object.values(k)); K.replaceChildren(); for (const n of Object.keys(Report.NAMES)) if (k[n]) { const r = el('div', 'k'), b = el('div', 'bar'); b.style.width = Math.max(2, k[n] / mx * 100) + '%'; if (n === 'clara') b.style.background = '#a9b19c'; if (n === 'vermelha') b.style.background = '#9a4a22'; r.append(el('span', '', Report.NAMES[n]), b, el('span', 'n', k[n])); K.append(r); }
  }
  function quality(l) {
    const q = l.quality, box = $('r-quality'); box.replaceChildren(); box.hidden = !q; if (!q) return; const w = [];
    if (q.crowd > .45) w.push('Gado amontoado: animal escondido pode faltar ou repetir.'); if (q.move > .025) w.push('Câmera mexeu bastante.'); if (q.lum < 55) w.push('Imagem escura.'); if (q.tiny > .4) w.push('Gado longe da câmera.'); if (l.durMs && q.frames / (l.durMs / 1000) < 3) w.push('O celular não acompanhou a velocidade. Filme e envie o vídeo para uma conta melhor.'); if (l.doubtful) w.push(`${l.doubtful} ${l.doubtful > 1 ? 'aparições duvidosas ficaram' : 'aparição duvidosa ficou'} fora da conta.`);
    box.append(el('b', '', w.length ? 'Vale conferir as fotos antes de fechar' : 'Filmagem boa para contar')); if (w.length) { const u = el('ul'); w.forEach(x => u.append(el('li', '', x))); box.append(u); }
  }
  function chart(l) { const N = 32, b = Array(N).fill(0), d = Math.max(1, l.durMs); (l.events || []).forEach(t => b[Math.min(N - 1, Math.max(0, Math.floor(t / d * N)))]++); const m = Math.max(1, ...b); $('r-chart').innerHTML = b.map((v, i) => `<rect x="${i * 10 + 1}" y="${84 - v / m * 80}" width="8" height="${v / m * 80}" fill="#12150f"/>`).join(''); $('r-end').textContent = Report.fmtDur(l.durMs); }
  const bump = n => { if (Store.total(lot) + n < 0) return; lot.extra = (lot.extra || 0) + n; paintReport(); save(); };
  $('r-plus').onclick = () => bump(1); $('r-minus').onclick = () => bump(-1);
  $('r-expected').oninput = e => { lot.expected = e.target.value === '' ? null : Math.max(0, Math.round(+e.target.value)); paintReport(); save(); };
  $('r-lot').oninput = e => { lot.lot = e.target.value; const g = Store.groups().find(x => x.name.toLowerCase() === lot.lot.trim().toLowerCase()); lot.gid = g?.id || null; if (g?.expected && !lot.expected) { lot.expected = g.expected; $('r-expected').value = g.expected; paintReport(); } save(); }; $('r-note').oninput = e => { lot.note = e.target.value; save(); };
  const doShare = async () => { const b = await Report.card(lot, S().farm); if (await Report.share(b, 'contagem.png', `${Store.total(lot)} cabeças${lot.lot ? ' - ' + lot.lot : ''}`)) toast('Imagem baixada'); };
  $('r-share').onclick = $('r-share-top').onclick = doShare; $('r-csv').onclick = () => Report.share(Report.lotCSV(lot), 'lote.csv'); $('r-diag').onclick = () => Report.share(new Blob([lot.diag], { type: 'text/plain' }), `diagnostico-${Store.total(lot)}.txt`).then(r => r && toast('Arquivo baixado')); $('r-print').onclick = () => print(); $('btn-csv-all').onclick = async () => Report.share(Report.allCSV((await Store.all()).filter(l => !filter || inGroup(l, filter))), 'contagens.csv');
  $('btn-report-back').onclick = () => { clearTimeout(saveT); Store.save(lot).catch(() => { }).then(() => { if (['home', 'history', 'group'].includes(view)) renderLots(); }); show(backTo === 'new' ? 'home' : backTo); };
  $('r-delete').onclick = () => sheet('Apagar esta contagem?', b => { b.append(el('p', 'muted', 'O total e as fotos somem deste aparelho. Não dá para desfazer.')); const y = el('button', 'btn primary', 'Apagar contagem'); y.style.cssText = 'width:100%;margin-top:18px'; y.onclick = async () => { clearTimeout(saveT); await Store.del(lot.id); closeSheet(); show(backTo === 'new' ? 'home' : backTo); }; b.append(y); });

  /* ---------- folhas ---------- */
  const dlg = $('sheet'); dlg.onclick = e => { if (e.target === dlg) closeSheet(); }; const closeSheet = () => { document.activeElement?.blur?.(); dlg.close(); };
  dlg.onclose = () => { document.documentElement.classList.remove('locked'); dlg.style.transform = ''; };
  $('sheet-x').onclick = closeSheet;
  { // puxar a folha para baixo também fecha
    const top = $('sheet-top'); let y0 = null, dy = 0; const end = () => { if (y0 === null) return; y0 = null; dlg.style.transition = 'transform .18s'; dlg.style.transform = ''; if (dy > 70) closeSheet(); dy = 0; };
    top.onpointerdown = e => { if (e.target.closest('button')) return; y0 = e.clientY; dy = 0; dlg.style.transition = 'none'; top.setPointerCapture(e.pointerId); };
    top.onpointermove = e => { if (y0 === null) return; dy = Math.max(0, e.clientY - y0); dlg.style.transform = `translateY(${dy}px)`; }; top.onpointerup = top.onpointercancel = end;
  }
  function sheet(title, build) { const b = $('sheet-body'); b.replaceChildren(); $('sheet-title').textContent = title; build(b); document.documentElement.classList.add('locked'); if (!dlg.open) dlg.showModal(); if (document.activeElement?.tagName === 'INPUT') document.activeElement.blur(); b.scrollTop = 0; }   // foco no título: campo de texto não pode abrir o teclado sozinho
  const seg = (opts, val, cb) => { const d = el('div', 'seg'); for (const [v, n] of opts) { const b = el('button', v === val ? 'on' : '', n); b.onclick = () => { [...d.children].forEach(c => c.classList.toggle('on', c === b)); cb(v); }; d.append(b); } return d; };
  function animalSheet(a) { sheet('Animal ' + a.n, b => { if (a.blob) b.append(photo(a)); const ch = f => v => { a[f] = v; paintReport(); save(); }; b.append(el('p', 'muted sm', 'Espécie'), seg([['bovino', 'Gado'], ['equino', 'Cavalo'], ['ovino', 'Carneiro'], ['caprino', 'Cabra'], ['ave', 'Ave']], a.species, v => { a.species = v; a.cat = null; paintReport(); paintBrush(); save(); animalSheet(a); }), el('p', 'muted sm', 'Categoria'), seg(Report.CATS[a.species] || [], a.cat, ch('cat')), ...(a.species === 'bovino' ? [el('p', 'muted sm', 'Pelagem'), seg([['clara', 'Clara'], ['escura', 'Escura'], ['vermelha', 'Vermelha']], a.coat, ch('coat'))] : [])); const x = el('button', 'btn' + (a.off ? '' : ' primary'), a.off ? 'Voltar para a conta' : 'Tirar da conta'); x.style.width = '100%'; x.id = 'a-toggle'; x.onclick = () => { if (a.twin) { const p = lot.animals.find(y => y.n === a.twin); if (p) answer(p, 'um'); } else if (a.off) { a.off = false; a.ans = 'um'; paintReport(); save(); } else answer(a, 'rep'); closeSheet(); }; b.append(x); if (!a.twin && !a.off && !twinOf(a)) { const t = el('button', 'btn', a.species === 'bovino' ? 'Tem um bezerro junto' : 'Tem um filhote junto'); t.style.cssText = 'width:100%;margin-top:10px'; t.id = 'a-twin'; t.onclick = () => { answer(a, 'dois', true); closeSheet(); }; b.append(t); } }); }
  function tips(then) { sheet('Para a conta sair certa', b => { const u = el('ul', 'steps'); for (const [t, d] of [['Filme uma passagem, não um bolo', 'Porteira, corredor ou carreador. Em fila a IA enxerga cada um.'], ['Fique parado e alto', 'Em cima da cerca ou da caminhonete, apontando um pouco para baixo.'], ['De lado e a uns 5 a 15 metros', 'O animal inteiro aparece, do focinho à cauda.'], ['Sol nas suas costas', 'Contra o sol o gado vira sombra e a IA perde animais.']]) { const l = el('li'); l.append(el('b', '', t), el('span', '', d)); u.append(l); } const g = el('button', 'btn primary', then ? 'Entendi, abrir câmera' : 'Entendi'); g.style.width = '100%'; g.id = 'tips-ok'; g.onclick = () => { Store.set({ seenTips: true }); closeSheet(); then?.(); }; b.append(u, g); }); }
  $('btn-tips').onclick = () => tips();
  $('btn-settings').onclick = () => sheet('Ajustes', b => {
    const s = S(), row = (n, c) => { const r = el('label', 'row', n); r.append(c); b.append(r); }, sw = k => { const i = el('input', 'sw'); i.type = 'checkbox'; i.checked = s[k]; i.onchange = () => Store.set({ [k]: i.checked }); return i; };
    const f = el('input'); f.type = 'text'; f.value = s.farm; f.maxLength = 40; f.placeholder = 'Aparece no relatório'; f.oninput = () => Store.set({ farm: f.value }); row('Fazenda', f); row('Som a cada animal', sw('sound')); row('Vibrar a cada animal', sw('vibrate')); row('Gravar vídeo ao contar ao vivo', sw('record'));
    if (!standalone()) { const i = el('button', 'link', 'Como instalar'); i.onclick = install; row('Instalar no celular', i); }
    if (ios) b.append(el('p', 'muted sm', standalone() ? 'Câmera: o iPhone pede permissão uma vez a cada vez que o app é aberto. Depois ela fica pronta por 10 minutos entre uma contagem e outra.' : 'Câmera: para o Safari não perguntar mais, toque no ícone ao lado do endereço, depois em Ajustes do Site, Câmera e Permitir.'));
    const M = Store.memory(); if (M.lots.length || M.samples.length) { const lv = ['mais rígida', 'pouco mais rígida', 'padrão', 'pouco mais solta', 'mais solta'], x = el('button', 'link', 'Esquecer'); x.id = 'ai-forget'; x.onclick = () => { if (!x.dataset.sure) { x.dataset.sure = 1; x.textContent = 'Apagar mesmo?'; return; } Store.setMemory(null); closeSheet(); toast('A IA voltou ao padrão'); }; row(`A IA aprendeu com ${M.lots.length} ${M.lots.length === 1 ? 'contagem' : 'contagens'} e ${M.samples.length} ${M.samples.length === 1 ? 'foto' : 'fotos'}`, x); b.append(el('p', 'muted sm', `Conta por vídeo: ${lv[Learn.level(M.lots, 'file') + 2]}. Ao vivo: ${lv[Learn.level(M.lots, 'live') + 2]}.`)); }
    b.append(el('p', 'muted sm', `Gratuito. Vídeos e fotos ficam só neste aparelho.${AI.ok ? ` IA usando ${AI.threads} ${AI.threads > 1 ? 'núcleos' : 'núcleo'}, ${Math.round(AI.ms)} ms por quadro.` : ''} Detector YOLOX e classificador TinyViT (Apache 2.0). Versão ${VERSION}.`));
  });

  /* ---------- lotes ---------- */
  function lotItem(l) { const li = el('li'), b = el('button'), ph = el('span', 'ph'), m = el('span', 'm'), P = l.animals.filter(a => a.blob && !a.off && !a.twin).slice(0, 4), use = P.length >= 4 ? P : P.slice(0, 1); if (use.length === 1) ph.classList.add('one'); use.forEach(a => { const i = el('img'); i.src = url(a.blob); i.alt = ''; ph.append(i); }); m.append(el('b', '', l.lot || 'Sem lote')); const d = l.expected ? Store.total(l) - l.expected : 0; m.append(el('span', '', new Date(l.date).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }))); if (d) { m.append(document.createElement('br'), el('span', 'miss', d < 0 ? `faltam ${-d}` : `sobram ${d}`)); } b.append(ph, m, el('span', 'n', Store.total(l))); if (picking) { b.setAttribute('aria-pressed', picking.has(l.id)); b.classList.toggle('sel', picking.has(l.id)); } b.onclick = () => { if (!picking) return openReport(l); picking.has(l.id) ? picking.delete(l.id) : picking.add(l.id); b.classList.toggle('sel', picking.has(l.id)); b.setAttribute('aria-pressed', picking.has(l.id)); paintPick(); }; li.append(b); return li; }
  /* apagar contagens: escolher uma, várias ou todas */

  function paintPick() { $('h-bar').hidden = !picking; $('btn-pick').textContent = picking ? 'Cancelar' : 'Apagar'; $('btn-pick').hidden = !shown.length; $('btn-csv-all').hidden = !shown.length || !!picking; if (picking) { $('h-del').disabled = !picking.size; $('h-del').textContent = picking.size ? `Apagar ${picking.size}` : 'Toque nas contagens'; $('h-all').textContent = picking.size === shown.length ? 'Desmarcar' : 'Marcar todas'; } }
  $('btn-pick').onclick = () => { picking = picking ? null : new Set(); renderLots(); };
  $('h-all').onclick = () => { picking = new Set(picking.size === shown.length ? [] : shown.map(l => l.id)); renderLots(); };
  $('h-del').onclick = () => { const ids = [...picking], n = ids.length; sheet(n > 1 ? `Apagar ${n} contagens?` : 'Apagar 1 contagem?', b => { b.append(el('p', 'muted', 'Os totais e as fotos somem deste aparelho. Não dá para desfazer.')); const y = el('button', 'btn primary wide', 'Apagar'); y.id = 'h-yes'; y.style.marginTop = '18px'; y.onclick = async () => { for (const id of ids) await Store.del(id); picking = null; closeSheet(); renderLots(); toast(n > 1 ? `${n} contagens apagadas` : 'Contagem apagada'); }; b.append(y); }); };
  const inGroup = (l, g) => l.gid ? l.gid === g.id : !!l.lot && l.lot.trim().toLowerCase() === g.name.toLowerCase();
  const diffText = (n, e) => !e ? '' : n < e ? `Faltam ${e - n}` : n > e ? `Sobram ${n - e}` : 'Confere com o esperado';
  function trend(H) { const R = H.slice(0, 12).reverse(), mx = Math.max(1, ...R.map(Store.total)); return R.length > 1 ? `<svg viewBox="0 0 ${Math.max(6, R.length) * 40} 120" preserveAspectRatio="xMinYMax meet" role="img" aria-label="Totais das últimas contagens">${R.map((l, i) => { const v = Store.total(l), h = v / mx * 92; return `<rect x="${i * 40 + 3}" y="${120 - h}" width="34" height="${h}" rx="3" fill="${i === R.length - 1 ? '#ffc400' : '#12150f'}"/><text x="${i * 40 + 20}" y="${114 - h}" text-anchor="middle" font-size="14" font-weight="700" fill="#12150f">${v}</text>`; }).join('')}</svg>` : ''; }
  function chips(box, opts, val, cb) { box.hidden = !opts.length; box.replaceChildren(...opts.map(([v, n]) => { const b = el('button', v === val ? 'on' : '', n); b.setAttribute('aria-pressed', v === val); b.onclick = () => cb(v); return b; })); }
  const kindName = g => (g.kind === 'pasto' ? 'Pasto' : 'Lote') + (g.expected ? `, ${g.expected} esperados` : '');
  function renderGroups(L) {
    const G = Store.groups(); $('groups-empty').hidden = !!G.length;
    $('groups').replaceChildren(...G.map(g => { const last = L.find(l => inGroup(l, g)), n = last && Store.total(last), li = el('li'), b = el('button'); b.append(el('b', '', g.name)); const s = el('span', 's', kindName(g)); if (last && g.expected && n !== g.expected) s.append(el('span', 'miss', '. ' + diffText(n, g.expected))); b.append(s, el('span', 'n', last ? n : '–')); b.onclick = () => { gid = g.id; show('group'); }; li.append(b); return li; }));
    if (view !== 'group') return; const g = G.find(x => x.id === gid); if (!g) return show('groups');
    const M = L.filter(l => inGroup(l, g)), last = M[0], n = last ? Store.total(last) : 0, d = $('g-diff'); $('g-name').textContent = g.name; $('g-info').textContent = kindName(g); $('g-num').textContent = last ? n : '–'; $('g-when').textContent = last ? 'contados em ' + new Date(last.date).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' }) : 'ainda não contado';
    d.textContent = last ? diffText(n, g.expected) : ''; d.className = n === g.expected ? 'ok' : 'bad'; $('g-lots').replaceChildren(...M.map(lotItem)); $('g-empty').hidden = !!M.length; $('g-trend').innerHTML = trend(M);
  }
  function groupSheet(g, done) {
    sheet(g ? 'Editar' : 'Criar lote ou pasto', b => {
      const v = { kind: 'lote', name: '', expected: null, species: 'auto', ...g }, f = (t, type, val, ph, cb) => { const l = el('label', 'fld', t), i = el('input'); i.type = type; i.value = val ?? ''; i.placeholder = ph; if (type === 'number') { i.inputMode = 'numeric'; i.min = 0; } else i.maxLength = 40; i.oninput = () => cb(i.value); l.append(i); b.append(l); return i; };
      b.append(seg([['lote', 'Lote'], ['pasto', 'Pasto']], v.kind, x => { v.kind = x; })); const nm = f('Nome', 'text', v.name, 'Pasto Sul, Lote 3', x => { v.name = x; }); nm.id = 'gf-name'; f('Quantos animais deveria ter?', 'number', v.expected, 'Opcional', x => { v.expected = Math.round(+x) || null; }).id = 'gf-exp';
      b.append(el('p', 'sm', 'Animal'), seg(TARGETS, v.species, x => { v.species = x; })); const ok = el('button', 'btn primary wide', g ? 'Salvar' : 'Criar'); ok.id = 'gf-ok';
      ok.onclick = () => { v.name = v.name.trim(); const G = Store.groups(); if (!v.name) { nm.focus(); return toast('Dê um nome'); } if (G.some(x => x.id !== v.id && x.name.toLowerCase() === v.name.toLowerCase())) return toast('Já existe um com esse nome'); if (g) Store.setGroups(G.map(x => x.id === g.id ? v : x)); else { v.id = 'g' + Date.now(); Store.setGroups([...G, v]); } closeSheet(); done(v); }; b.append(ok);
      if (g) { const x = el('button', 'link danger', 'Apagar este ' + g.kind); x.onclick = () => { if (x.dataset.sure) { Store.setGroups(Store.groups().filter(y => y.id !== g.id)); if (S().gid === g.id) Store.set({ gid: null }); closeSheet(); show('groups'); toast('Apagado. Os relatórios continuam guardados.'); } else { x.dataset.sure = 1; x.textContent = 'Toque de novo para apagar'; } }; b.append(x); }
    });
  }
  const openGroup = g => { gid = g.id; show('group'); };
  $('btn-new-lot').onclick = $('btn-new-lot2').onclick = () => groupSheet(null, openGroup); $('btn-group-back').onclick = () => show('groups');
  $('g-edit').onclick = () => { const old = Store.groups().find(g => g.id === gid); groupSheet(old, async v => { if (old.name !== v.name) for (const l of await Store.all()) if (inGroup(l, old)) { l.lot = v.name; l.gid = v.id; await Store.save(l).catch(() => { }); } show('group'); }); };
  const choose = g => { Store.set({ gid: g?.id || null, ...(g && { target: g.species || 'auto' }) }); renderNew(); };
  $('g-count').onclick = () => { choose(Store.groups().find(g => g.id === gid)); show('new'); };
  const TARGETS = [['auto', 'Auto'], ['bovino', 'Gado'], ['equino', 'Cavalo'], ['ovino', 'Carneiro'], ['caprino', 'Cabra'], ['ave', 'Aves']];
  function renderNew() {
    const G = Store.groups(), cur = G.find(g => g.id === S().gid); chips($('n-groups'), [[null, 'Sem lote'], ...G.map(g => [g.id, g.name]), ['+', '+ Criar']], cur?.id || null, v => v === '+' ? groupSheet(null, choose) : choose(G.find(g => g.id === v)));
    const s = seg(TARGETS, S().target, v => Store.set({ target: v })); s.id = 'h-target'; s.setAttribute('role', 'group'); s.setAttribute('aria-labelledby', 'pick-l'); $('h-target').replaceWith(s); $('n-groups').querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  function welcome() {
    show('welcome'); $('w-farm').value = S().farm; const t0 = performance.now(), n = $('w-num'); (function up() { const k = Math.min(1, (performance.now() - t0) / 2200); n.textContent = Math.round(38 * (1 - (1 - k) ** 3)); if (k < 1 && view === 'welcome') requestAnimationFrame(up); })();
    $('w-go').onclick = () => { Store.set({ started: true, farm: $('w-farm').value.trim() }); show('home'); };
  }
  let renderN = 0;
  async function renderLots() {
    const n = ++renderN, L = await Store.all(); if (n !== renderN || !['home', 'history', 'groups', 'group'].includes(view)) return; $('farm').textContent = S().farm; renderGroups(L); urls.forEach(URL.revokeObjectURL); urls = [];
    const last = L[0]; $('tag-num').textContent = last ? Store.total(last) : '000'; $('tag-num').classList.toggle('n4', !!last && Store.total(last) > 999); $('tag-label').textContent = last ? 'Última contagem' : 'Pronto para contar'; $('tag-date').textContent = last ? new Date(last.date).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }) : ''; $('tag-foot').textContent = last ? (last.lot || 'Sem lote') + (last.expected ? `, esperado ${last.expected}` : '') : 'Filme os animais passando. O total aparece aqui.'; $('home-tag').onclick = () => last ? openReport(last) : show('new');
    const now = new Date(), T = L.map(Store.total), mon = L.filter(l => { const d = new Date(l.date); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); }); $('strip').hidden = !L.length; $('s-month').textContent = mon.reduce((a, l) => a + Store.total(l), 0); $('s-n').textContent = L.length; $('s-max').textContent = Math.max(0, ...T);
    $('recent-wrap').hidden = !L.length; const home = view === 'home'; $('recent').replaceChildren(...(home ? L.slice(0, 3).map(lotItem) : [])); const G = Store.groups(); if (filter && !G.some(g => g.id === filter.id)) filter = null; const H = view === 'history' ? L.filter(l => !filter || inGroup(l, filter)) : []; chips($('h-filter'), G.length ? [[null, 'Todos'], ...G.map(g => [g.id, g.name])] : [], filter?.id || null, v => { filter = G.find(g => g.id === v) || null; if (picking) picking.clear(); renderLots(); });
    $('history').replaceChildren(...H.map(lotItem)); $('history-empty').hidden = !!H.length; if (view === 'history') { shown = H; paintPick(); } $('lots-dl').replaceChildren(...[...new Set([...G.map(g => g.name), ...L.map(l => l.lot)].filter(Boolean))].map(v => { const o = el('option'); o.value = v; return o; }));
    $('trend').innerHTML = trend(H);
  }

  /* ---------- eventos ---------- */
  const live = () => S().seenTips ? openScan('live') : tips(() => openScan('live'));
  $('btn-live').onclick = live; $('nav-go').onclick = $('btn-new').onclick = () => show('new'); $('btn-new-back').onclick = () => show('home'); $('btn-upload').onclick = () => $('file-input').click();
  $('file-input').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openScan('file', f); };
  $('btn-back').onclick = () => { if (run) stopRec(run); leaveScan(); };
  $('btn-start').onclick = () => { if (!run) return; run.on ? finish() : run.mode === 'live' && !run.finishing && startLive(); };
  const paintSound = () => $('snd').setAttribute('href', S().sound ? '#i-sound' : '#i-mute'); $('btn-sound').onclick = () => { Store.set({ sound: !S().sound }); paintSound(); }; paintSound();
  document.addEventListener('visibilitychange', () => { if (!run?.on) return; if (!document.hidden) { lockScreen(); if (run.mode === 'file' && !run.held && !run.ended && !run.seek) play(); } });

  /* ---------- instalação ---------- */
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true, ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); let prompt = null;
  if (ios && !standalone()) $('btn-install').hidden = false;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; $('btn-install').hidden = false; }); addEventListener('appinstalled', () => { $('btn-install').hidden = true; toast('Instalado'); });
  async function install() { if (prompt) { prompt.prompt(); await prompt.userChoice; prompt = null; return; } sheet('Instalar no celular', b => { const u = el('ul', 'steps'); for (const [t, d] of ios ? [['Toque em Compartilhar', 'O quadrado com a seta para cima, na barra do navegador ou no menu.'], ['Adicionar à Tela de Início', 'Role a lista para achar a opção.'], ['Confirme em Adicionar', 'O brinco amarelo aparece junto dos seus aplicativos.']] : [['Abra o menu do navegador', 'Os três pontos no canto.'], ['Toque em Instalar aplicativo', 'Em alguns aparelhos: Adicionar à tela inicial.']]) { const l = el('li'); l.append(el('b', '', t), el('span', '', d)); u.append(l); } b.append(u); }); }
  $('btn-install').onclick = install;
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
  Store.migrate().then(() => { S().started ? show('home') : welcome(); if (new URLSearchParams(location.search).get('acao') === 'vivo') live(); }); setTimeout(() => AI.load().catch(() => { }), 600);
})();

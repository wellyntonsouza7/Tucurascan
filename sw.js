const V = 'ts-app-20', AI = 'ts-ai-1';
const SHELL = ['./', 'styles.css', 'store.js', 'report.js', 'app.js', 'ai-worker.js', 'tracker.js', 'camera.js', 'classify.js', 'decode.js', 'consensus.js', 'learn.js', 'species.js', 'manifest.webmanifest', 'fonts/archivo.woff2', 'icons/icon.svg', 'icons/icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V && x !== AI).map(x => caches.delete(x)))).then(() => self.clients.claim())));
// Isolamento de origem: libera vários núcleos para a IA mesmo em hospedagem sem cabeçalhos próprios (GitHub Pages).
const iso = r => { if (!r || !r.body || r.status !== 200) return r; const h = new Headers(r.headers); h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Resource-Policy', 'same-origin'); return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h }); };
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin || e.request.headers.has('range')) return;
  const heavy = /\/(vendor|models|fonts)\//.test(u.pathname);
  e.respondWith((async () => {
    const c = await caches.open(heavy ? AI : V), key = e.request.mode === 'navigate' ? './' : e.request;
    if (heavy) { const hit = await c.match(key); if (hit) return iso(hit); }
    try { const r = await fetch(e.request); if (r.ok) e.waitUntil(c.put(key, r.clone())); return iso(r); }
    catch (err) { const hit = await c.match(key, { ignoreSearch: true }) || await caches.match(key); if (hit) return iso(hit); throw err; }
  })());
});

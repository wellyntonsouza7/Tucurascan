const V = 'tucurascan-v6';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'tracker.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'detector.js', 'vendor/ort/ort.wasm.min.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
// Arquivos do app: rede primeiro (sempre a versão nova), cache se estiver offline.
// Bibliotecas de IA e pesos do modelo (grandes e fixos): cache primeiro.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const own = new URL(e.request.url).origin === location.origin;
  const heavy = !own || /\/(vendor|models)\//.test(e.request.url);
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(e.request);
    if (heavy && hit) return hit;
    try {
      const r = await fetch(e.request);
      if (r && (r.ok || r.type === 'opaque')) c.put(e.request, r.clone());
      return r;
    } catch (err) { if (hit) return hit; throw err; }
  }));
});

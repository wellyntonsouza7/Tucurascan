const V = 'tucurascan-v2';
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'tracker.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'vendor/tf.min.js', 'vendor/coco-ssd.min.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
// cache-first com atualização em segundo plano (inclui bibliotecas de IA e pesos do modelo para uso offline)
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(e.request);
    const net = fetch(e.request).then(r => { if (r && (r.ok || r.type === 'opaque')) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});

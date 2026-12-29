// Servidor de teste: aplica o arquivo _headers como o Netlify e aceita "Range" (pular no vídeo).
const http = require('http'), fs = require('fs'), path = require('path'); const root = path.join(__dirname, '..'), T = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', wasm: 'application/wasm', webmanifest: 'application/manifest+json', woff2: 'font/woff2', webm: 'video/webm', mp4: 'video/mp4' };
http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.join(root, p); if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  const n = fs.statSync(f).size, h = { 'Content-Type': T[f.split('.').pop()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' }; if (!process.env.SEM_ISOLAMENTO) Object.assign(h, { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' });
  const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || ''); if (m) { const a = +m[1], b = m[2] ? Math.min(+m[2], n - 1) : n - 1; r.writeHead(206, { ...h, 'Content-Range': `bytes ${a}-${b}/${n}`, 'Content-Length': b - a + 1 }); return fs.createReadStream(f, { start: a, end: b }).pipe(r); }
  r.writeHead(200, { ...h, 'Content-Length': n }); fs.createReadStream(f).pipe(r);
}).listen(+process.env.PORT || 8080);

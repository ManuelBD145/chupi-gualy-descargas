// Chupi Gualy sin internet: la primera vez se guarda todo el juego en el dispositivo y después abre al instante, aunque no haya conexión.
// Si hay conexión, cada vez que se abre se mira si hay una versión nueva; en cuanto está guardada toma el mando y updater.js recarga el juego (o avisa si estás jugando).
// tools/web-release.mjs (lo llama publish-web.ps1) cambia 7869b6d-20261213202434 por un código distinto en cada publicación.
const BUILD = '7869b6d-20261213202434';
const CACHE = 'chupi-gualy-' + BUILD;
const CORE = [
  './', 'index.html', 'vr.js', 'pwa.js', 'updater.js', 'manifest.webmanifest', 'logo.webp',
  'vendor/three.min.js',
  'fonts/fredoka-latin-400-normal.woff2', 'fonts/fredoka-latin-600-normal.woff2', 'fonts/fredoka-latin-700-normal.woff2',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    try {
      // cache: 'reload' = se baja de verdad de internet (no de la memoria del navegador, que en GitHub Pages guarda 10 minutos)
      await Promise.all(CORE.map(async u => { const r = await fetch(new Request(u, { cache: 'reload' })); if (!r.ok) throw new Error(u + ' ' + r.status); await c.put(u, r); }));
      if (BUILD.charAt(0) !== '_') { // publicado (no el modo de pruebas): si el servidor aún sirve archivos de otra versión (red de reparto a medias), no se instala
        const j = await (await fetch(new Request('build.json', { cache: 'reload' }))).json();
        if (j.build !== BUILD) throw new Error('archivos de otra versión: ' + j.build);
      }
    } catch (err) { await caches.delete(CACHE); throw err; }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('chupi-gualy-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then(res => { if (res && res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    return (await net) || Response.error();
  }));
});

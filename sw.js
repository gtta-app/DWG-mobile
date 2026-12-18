// Automatikusan generált fájl (tools/build-pwa.mjs) – kézzel ne szerkeszd.
const CACHE = "dwgmobile-1.13.0-5476864bbf";
const FILES = ["./","css/style.css","icons/apple-touch-icon.png","icons/icon-192.png","icons/icon-512.png","icons/icon-maskable-512.png","icons/icon.svg","index.html","js/aci.js","js/afl.js","js/aflui.js","js/app.js","js/basemap.js","js/compass.js","js/corrigo.js","js/crs.js","js/dwgimages.js","js/dxf.js","js/edit.js","js/geom.js","js/gnss.js","js/icons.js","js/iono.js","js/kml.js","js/model.js","js/photo.js","js/proj.js","js/render.js","js/store.js","js/version.js","js/weather.js","js/worker.js","manifest.webmanifest","templates/afl_sablon.dxf","vendor/acad-ts.LICENSE","vendor/acad-ts.min.js","vendor/libredwg/libredwg-web.js","vendor/libredwg/libredwg-web.wasm"];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE && k.startsWith('dwgmobile-')) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // időjárás, térképcsempék stb.: hálózatról
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await c.match('./') : null);
    if (hit) return hit;
    try { return await fetch(req); }
    catch (err) { if (req.mode === 'navigate') { const idx = await c.match('./'); if (idx) return idx; } throw err; }
  })());
});

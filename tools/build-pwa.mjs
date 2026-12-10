// A web/ könyvtárból elkészíti a PWA service workerét (web/sw.js):
// minden fájl előre letöltődik, így az alkalmazás internet nélkül is indul.
// Használat: node tools/build-pwa.mjs
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';

const root = new URL('../web/', import.meta.url).pathname;
const skip = new Set(['sw.js']);
const files = [];
(function walk(d) {
  for (const n of readdirSync(d).sort()) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else { const r = relative(root, p).split('\\').join('/'); if (!skip.has(r) && !n.startsWith('.')) files.push(r); }
  }
})(root);
const h = createHash('sha256');
for (const f of files) { h.update(f); h.update(readFileSync(join(root, f))); }
const ver = (readFileSync(join(root, 'js/version.js'), 'utf8').match(/APP_VERSION\s*=\s*'([^']+)'/) || [])[1] || '0';
const cacheName = `dwgmobile-${ver}-${h.digest('hex').slice(0, 10)}`;

const sw = `// Automatikusan generált fájl (tools/build-pwa.mjs) – kézzel ne szerkeszd.
const CACHE = ${JSON.stringify(cacheName)};
const FILES = ${JSON.stringify(['./', ...files], null, 0)};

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
`;
writeFileSync(join(root, 'sw.js'), sw);
console.log(cacheName, files.length, 'fájl');

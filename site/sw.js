// Lets the app open without a connection. Always asks the network first, so updates arrive at once.
const CACHE = 'overheard-2';
const FILES = ['./app/', './css/style.css', './engine.wasm', './icon.svg', './data/sample.jsonl', './fonts/golos-text-latin-wght-normal.woff2', './fonts/literata-latin-wght-normal.woff2',
  ...['app', 'charts', 'collect', 'dom', 'engine', 'engine-worker', 'head', 'projects', 'quote', 'sources', 'state', 'store'].map((f) => `./js/${f}.js`),
  ...['brief', 'compare', 'highlights', 'home', 'places', 'posts', 'settings', 'themes', 'trends', 'video'].map((f) => `./js/views/${f}.js`)];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith('overheard-') && x !== CACHE).map((x) => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(request);
      if (res.ok) { const c = await caches.open(CACHE); await c.put(request, res.clone()); }
      return res;
    } catch (err) {
      const hit = await caches.match(request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});

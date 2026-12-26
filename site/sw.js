// Lets the app open without a connection. Always asks the network first, so updates arrive at once.
const CACHE = 'overheard-6';
const FILES = ['./app/', './css/style.css', './engine.wasm', './icon.svg', './data/sample.jsonl', './fonts/hanken-grotesk-latin-wght-normal.woff2',
  ...['app', 'charts', 'collect', 'common', 'dom', 'engine', 'engine-core', 'engine-worker', 'files', 'host', 'projects', 'search', 'sources', 'state', 'store', 'subreddits'].map((f) => `./js/${f}.js`),
  ...['home', 'overview', 'reader', 'report', 'results', 'settings', 'video'].map((f) => `./js/views/${f}.js`)];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith('overheard-') && x !== CACHE).map((x) => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    try {
      const res = await fetch(request);
      // Videos are fetched in pieces, which can't be kept and aren't needed offline.
      if (res.status === 200 && request.destination !== 'video' && !request.url.includes('/downloads/')) { const c = await caches.open(CACHE); await c.put(request, res.clone()); }
      return res;
    } catch (err) {
      const hit = await caches.match(request, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  })());
});

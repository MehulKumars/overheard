// Runs the built app the way Reddit does: its page in a frame, Reddit's own script in front of it, and its server
// behind the frame with a signed-in person. Reddit itself is the imitation in fake-reddit.mjs.
//   node test/stage.mjs      then open the address it prints
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { plugins, world } from './fake-reddit.mjs';

const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const kit = path.join(here, 'node_modules', '@devvit');
const { transformHTML } = await import(pathToFileURL(path.join(kit, 'cli/dist/util/AssetUploader.js')).href);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };
const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
/** What Reddit tells the frame about who opened which post. */
const bridge = (mode, url) => ({ signedRequestContext: `${b64({ alg: 'none' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 86400, devvit: { app: { name: 'overheard', slug: 'overheard', version: '0.0.1' }, subreddit: { id: 't5_test', name: 'overheard_dev' }, post: { id: 't3_open', author: 't2_me' }, user: { id: 't2_me', name: 'me' } } })}.x`, viewMode: mode, webViewClientData: { appConfig: { entrypoints: { default: `${url}/app/index.html`, app: `${url}/app/app.html` } } } });
// The tightest frame Reddit could reasonably use: no workers, no form submission, nothing from elsewhere.
const TIGHT = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; worker-src 'none'; form-action 'none'";

const freePort = () => new Promise((ok) => { const x = http.createServer().listen(0, () => { const { port } = x.address(); x.close(() => ok(port)); }); });
const up = new Set();
export const closeAll = () => { for (const close of up) close(); };
export async function stage({ delay = 0, port = 0, tight = false } = {}) {
  const w = world();
  const reddit = plugins(w, { delay });
  globalThis.devvit = { config: reddit.config };
  // The server listens as soon as it's loaded, so load a fresh copy for each stage.
  const server = path.join(here, 'dist', 'server', 'server.js');
  const inner = await freePort();
  process.env.WEBBIT_PORT = String(inner);
  delete require.cache[server];
  let running;
  const listen = http.Server.prototype.listen;
  http.Server.prototype.listen = function keep(...a) { running = this; return listen.apply(this, a); };
  try { require(server); } finally { http.Server.prototype.listen = listen; }

  let url;
  const outer = http.createServer(async (req, res) => {
    const at = new URL(req.url, 'http://x').pathname;
    if (at.startsWith('/api/')) {
      if (!req.headers.authorization?.startsWith('Bearer ')) { res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"not signed in"}'); return; }
      const to = http.request({ port: inner, path: at, method: req.method, headers: { ...req.headers, 'devvit-subreddit': 't5_test', 'devvit-subreddit-name': 'overheard_dev', 'devvit-app': 'overheard', 'devvit-user': 't2_me' } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      to.on('error', () => res.writeHead(502).end());
      req.pipe(to);
      return;
    }
    if (at === '/' || at === '/full') {
      const first = at === '/' ? 'index.html' : 'app.html';
      const page = `<!doctype html><title>A Reddit post</title><style>html,body{margin:0;height:100%;background:#8886}iframe{display:block;border:0;background:#fff;margin:auto;${at === '/' ? 'width:min(100%,760px);height:320px' : 'width:100%;height:100%'}}</style><script>
        const name = ${JSON.stringify(JSON.stringify(bridge(at === '/' ? 1 : 2, url)))};
        window.sent = [];
        addEventListener('message', (e) => { if (e.data?.type !== 'devvit-internal') return; window.sent.push(e.data); if (e.data.immersiveMode?.entryUrl?.endsWith('/app/app.html')) location.href = '/full'; });
        addEventListener('DOMContentLoaded', () => { const f = document.createElement('iframe'); f.name = name; f.title = 'Overheard'; f.allow = 'clipboard-write'; ${tight ? "f.sandbox = 'allow-scripts allow-same-origin';" : ''} f.src = '/app/${first}'; document.body.append(f); });
      </script><body></body>`;
      res.writeHead(200, { 'content-type': types['.html'] }).end(page);
      return;
    }
    try {
      if (at === '/devvit.js') { res.writeHead(200, { 'content-type': types['.js'] }).end(await readFile(path.join(kit, 'web-view-scripts/scripts/devvit.v1.min.js'))); return; }
      const file = path.normalize(path.join(here, 'dist', 'client', at.replace(/^\/app\//, '/')));
      let body = await readFile(file);
      // Reddit's upload tool adds its script to every page. Along the way the page loses its doctype.
      if (file.endsWith('.html')) body = transformHTML(body.toString(), '0.15.9').replace(/<script src="https:[^"]*"/, '<script src="/devvit.js"');
      res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...(tight ? { 'content-security-policy': TIGHT } : {}) }).end(body);
    } catch { res.writeHead(404).end('Not found'); }
  });
  await new Promise((ok) => { outer.listen(port, '127.0.0.1', ok); });
  url = `http://localhost:${outer.address().port}`;
  const close = () => { up.delete(close); for (const x of [outer, running]) { x.close(); x.closeAllConnections(); } };
  up.add(close);
  return { url, w, calls: reddit.calls, api: (route, question, headers = {}) => fetch(`${url}/api/${route}`, { method: 'POST', headers: { authorization: 'Bearer x', 'content-type': 'application/json', ...headers }, body: JSON.stringify(question) }), close };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(`The post is at ${(await stage({ delay: 300, port: 8090 })).url}, and the app at ${'http://localhost:8090'}/full`);

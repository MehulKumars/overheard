// A tiny static server for local use and tests: node scripts/serve.mjs [port]
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.jsonl': 'application/x-ndjson', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.mjs': 'text/javascript', '.mp4': 'video/mp4' };

export function serve(port = 0) {
  const server = http.createServer(async (req, res) => {
    let file = path.normalize(path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    if (file.endsWith(path.sep)) file += 'index.html';
    try { const body = await readFile(file); res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body); } catch { res.writeHead(404).end('Not found'); }
  });
  return new Promise((ok) => { server.listen(port, '127.0.0.1', () => ok({ url: `http://localhost:${server.address().port}`, close: () => server.close() })); });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(`Overheard is at ${(await serve(Number(process.argv[2]) || 8080)).url}`);

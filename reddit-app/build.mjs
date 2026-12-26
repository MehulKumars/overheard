// Puts the app together from Overheard's own screens and engine: node build.mjs
// Three of the site's files are swapped for the ones in src/: where posts come from, how searches are saved, and where it's running.
import * as esbuild from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.join(here, '..', 'site');
const src = path.join(here, 'src');
const client = path.join(here, 'dist', 'client');

const swapped = new Map([['sources.js', 'sources.js'], ['store.js', 'store.js'], ['host.js', 'host.js']].map(([a, b]) => [path.join(site, 'js', a), path.join(src, b)]));
const swap = {
  name: 'swap',
  setup(b) {
    b.onResolve({ filter: /^\.\.?\// }, (a) => {
      const file = path.resolve(a.resolveDir, a.path);
      if (swapped.has(file)) return { path: swapped.get(file) };
      return null;
    });
    // Turning videos into notes has nothing to do with Reddit.
    b.onLoad({ filter: /[\\/]views[\\/]video\.js$/ }, () => ({ contents: 'export default () => {};' }));
    // Reddit's packages are installed next to this file, not next to the site.
    b.onResolve({ filter: /^@devvit\// }, (a) => (a.pluginData ? null : b.resolve(a.path, { resolveDir: here, kind: a.kind, pluginData: true })));
  },
};

await rm(path.join(here, 'dist'), { recursive: true, force: true });
await mkdir(path.join(client, 'css'), { recursive: true });
/** The app's page is the site's page, without the parts that only make sense on a website. */
const page = (await readFile(path.join(site, 'app', 'index.html'), 'utf8'))
  .replace(/<!--[^>]*-->\n/g, '').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n/, '').replace(/<link rel="(icon|manifest|describedby)"[^>]*>\n/g, '').replace(/<meta name="robots"[^>]*>\n/, '')
  .replaceAll('../css/', 'css/').replaceAll('../js/', 'js/');
await Promise.all([
  writeFile(path.join(client, 'app.html'), page),
  cp(path.join(src, 'index.html'), path.join(client, 'index.html')),
  cp(path.join(src, 'opening.css'), path.join(client, 'css', 'opening.css')),
  cp(path.join(site, 'css', 'style.css'), path.join(client, 'css', 'style.css')),
  cp(path.join(site, 'fonts'), path.join(client, 'fonts'), { recursive: true }),
  cp(path.join(site, 'engine.wasm'), path.join(client, 'engine.wasm')),
  // Reddit wants the server as CommonJS. Say so, for anything that runs it here.
  mkdir(path.join(here, 'dist', 'server'), { recursive: true }).then(() => writeFile(path.join(here, 'dist', 'server', 'package.json'), '{"type":"commonjs"}\n')),
]);

const common = { bundle: true, minify: true, logLevel: 'warning', target: 'es2023', legalComments: 'none', absWorkingDir: here };
const builds = [
  { ...common, entryPoints: { app: path.join(site, 'js', 'app.js'), opening: path.join(src, 'opening.js'), 'engine-worker': path.join(site, 'js', 'engine-worker.js') }, outdir: path.join(client, 'js'), format: 'esm', platform: 'browser', splitting: true, chunkNames: '[name]-[hash]', plugins: [swap] },
  { ...common, entryPoints: { server: path.join(src, 'server.mjs') }, outdir: path.join(here, 'dist', 'server'), format: 'cjs', platform: 'node' },
];
await Promise.all(builds.map((b) => esbuild.build(b)));
console.log('Built into dist/.');

// Packs the server, the engine and the sources into one file that runs on its own: node build.mjs
// Then wraps that file for one-click installs in the Claude app. Both end up in dist/.
import * as esbuild from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, 'dist');
const bundle = path.join(dist, 'bundle');
const { version } = JSON.parse(await readFile(path.join(here, 'package.json'), 'utf8'));

await rm(dist, { recursive: true, force: true });
await mkdir(bundle, { recursive: true });
const file = path.join(dist, 'overheard-mcp.mjs');
await esbuild.build({
  entryPoints: [path.join(here, 'src', 'server.mjs')], outfile: file, bundle: true, platform: 'node', format: 'esm', target: 'node20', minify: true, legalComments: 'none', logLevel: 'warning',
  loader: { '.wasm': 'binary' },
  // Some of the kit's parts were written for Node's older module system and look for `require`.
  banner: { js: "import { createRequire as overheardRequire } from 'node:module'; const require = overheardRequire(import.meta.url);" },
});

const { TOOLS } = await import(new URL('../site/js/assistant.js', import.meta.url).href);
const manifest = JSON.parse(await readFile(path.join(here, 'manifest.json'), 'utf8'));
await writeFile(path.join(bundle, 'manifest.json'), JSON.stringify({ ...manifest, version, tools: TOOLS.map(({ name, title }) => ({ name, description: title })) }, null, 2));
await cp(file, path.join(bundle, 'overheard-mcp.mjs'));
await cp(path.join(here, '..', 'site', 'icon-512.png'), path.join(bundle, 'icon.png'));
const mcpb = path.join(here, 'node_modules', '@anthropic-ai', 'mcpb', 'dist', 'cli', 'cli.js');
for (const args of [['validate', path.join(bundle, 'manifest.json')], ['pack', bundle, path.join(dist, 'overheard.mcpb')]]) execFileSync(process.execPath, [mcpb, ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
await rm(bundle, { recursive: true });
// `--to folder` also puts the two downloads somewhere else, which is how they get onto the website.
const to = process.argv[process.argv.indexOf('--to') + 1];
if (process.argv.includes('--to')) { await mkdir(to, { recursive: true }); for (const f of ['overheard-mcp.mjs', 'overheard.mcpb']) await cp(path.join(dist, f), path.join(to, f)); }
console.log(`Built version ${version} into ${path.relative(process.cwd(), dist) || dist}.`);

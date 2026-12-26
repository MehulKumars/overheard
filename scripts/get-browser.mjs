// Gets a browser ready for the tests: node scripts/get-browser.mjs firefox   (chromium, firefox or webkit)
// Linux may need extra parts to run it. They come from a server that's very slow on some days, so they're only
// asked for if the browser won't start without them.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const name = process.argv[2] ?? 'chromium';
const playwright = (...args) => { if (spawnSync('npx', ['playwright', ...args], { stdio: 'inherit', shell: process.platform === 'win32' }).status !== 0) throw new Error(`"playwright ${args.join(' ')}" failed`); };
const starts = async () => { await (await createRequire(import.meta.url)('playwright')[name].launch()).close(); };

playwright('install', name);
try { await starts(); } catch (e) {
  if (process.platform !== 'linux') throw e;
  console.log(`${name} needs more parts before it can start.`);
  playwright('install-deps', name);
  await starts();
}
console.log(`${name} is ready.`);

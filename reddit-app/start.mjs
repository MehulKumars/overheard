// Gets Overheard running on Reddit: node start.mjs (or double-click start.cmd on Windows).
// The first time, Reddit's own tool opens your browser to sign in and give the app a name. After that it goes straight to your test subreddit.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
process.chdir(here);
const say = (...lines) => console.log(`\n${lines.join('\n')}\n`);
const run = (command) => spawnSync(command, { stdio: 'inherit', shell: true }).status === 0;
const stop = (...lines) => { say(...lines); process.exit(1); };
const named = () => /^[a-z][a-z0-9-]{2,19}$/.test(JSON.parse(readFileSync('devvit.json', 'utf8')).name);

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 12)) stop(`This needs Node.js 24. You have ${process.versions.node}.`, 'Get the newest one from https://nodejs.org, then start this again.');
if (!existsSync(path.join(here, '..', 'site', 'engine.wasm'))) stop('The rest of Overheard is missing. Keep this folder inside the one it came in.');

if (!existsSync('node_modules/devvit')) {
  say('Step 1 of 3: getting Reddit\'s tools. This happens once and takes a minute or two.');
  if (!run('npm install --no-fund --no-audit')) stop('That didn\'t work. Check your connection, then start this again.');
}

if (!named()) {
  say('Step 2 of 3: registering the app with Reddit. This happens once.', 'Press Enter when asked. Your browser opens: sign in to Reddit, choose a short name for the app, and come back here.', 'The name can be anything free, for example overheard-mehul. Don\'t put "reddit" in it.');
  // Reddit's tool rewrites package.json and starts a git repository. Neither is wanted here.
  const before = readFileSync('package.json', 'utf8');
  const git = existsSync('.git');
  const ok = run('npx devvit init');
  writeFileSync('package.json', before);
  if (!git && existsSync('.git')) rmSync('.git', { recursive: true, force: true });
  if (!ok || !named()) stop('The app isn\'t registered yet. Start this again when you\'re ready.');
}

say('Step 3 of 3: putting the app on Reddit.');
if (!run('node build.mjs')) stop('The app couldn\'t be built. The message above says why.');
say('When you see "Playtest ready", open the address under it and press "Open Overheard" on the post.', 'Your subreddit is private, and the app stays there after you close this window.');
run('npx devvit playtest');

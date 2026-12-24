// Films the app for the front page and the README: node build.mjs && node test/film.mjs
// Everything on screen is the site's built-in example: invented posts about made-up notes apps. Needs ffmpeg.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stage } from './stage.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const site = path.join(import.meta.dirname, '..', '..', 'site');
const tmp = mkdtempSync(path.join(tmpdir(), 'overheard-film-'));

/** The example, laid out as an imitation Reddit: one subreddit named after the app, and two others. */
function example() {
  const rows = readFileSync(path.join(site, 'data', 'sample.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  // The example has its own dates. Move it so the newest thing in it was written an hour ago.
  const shift = Math.floor(Date.now() / 1000) - 3600 - Math.max(...rows.map((r) => r.created));
  const id = (x) => x.replace('sample:', 'q').replaceAll('/', 'x').toLowerCase();
  const subs = new Map([['quillo', 3100], ['ExampleNotes', 48000], ['ExampleStudents', 120000]].map(([name, members]) => [name.toLowerCase(), { name, members }]));
  const posts = [];
  const comments = new Map();
  const all = new Map();
  rows.filter((r) => r.kind === 'post').forEach((r, i) => {
    const text = `${r.title} ${r.body}`;
    const p = { id: id(r.id), subreddit: /quillo/i.test(r.title) && i % 2 === 0 ? 'quillo' : i % 3 ? 'ExampleNotes' : 'ExampleStudents', title: r.title, selftext: r.body, createdUtc: r.created + shift, author: `p${r.voice}`, score: r.score, text };
    posts.push(p); comments.set(p.id, []); all.set(r.id, p);
  });
  for (const r of rows.filter((x) => x.kind === 'comment')) {
    const top = all.get(r.thread);
    const parent = all.get(r.parent);
    if (!top || !parent) continue;
    const c = { id: id(r.id), body: r.body, parentId: `${parent === top ? 't3' : 't1'}_${parent.id}`, linkId: `t3_${top.id}`, subreddit: top.subreddit, createdUtc: r.created + shift, author: `p${r.voice}`, score: r.score, kids: [] };
    all.set(r.id, c);
    (parent === top ? comments.get(top.id) : parent.kids).push(c);
  }
  posts.sort((a, b) => b.createdUtc - a.createdUtc);
  return { subs, posts, comments };
}

const s = await stage({ delay: 160, w: example() });
const browser = await chromium.launch();
const [W, H] = [1280, 800];
const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1.5, colorScheme: 'light' });
await page.route('https://**', (r) => r.fulfill({ contentType: 'text/javascript', body: '' }));
await page.goto(`${s.url}/full`);
const f = page.frameLocator('iframe');
await f.locator('#words').waitFor();
await page.evaluate(() => {
  const c = document.createElement('div');
  c.id = 'hand';
  c.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M5 2.5v17l4.6-4.3 2.9 6.5 2.9-1.3-2.9-6.4h6.3z" fill="#17181a" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  c.style.cssText = 'position:fixed;left:0;top:0;z-index:9;pointer-events:none;transition:transform .55s cubic-bezier(.3,.7,.2,1);transform:translate(900px,620px)';
  document.body.append(c);
});
const rest = (ms) => page.waitForTimeout(ms);
const press = async (target) => {
  const b = await target.boundingBox();
  const [x, y] = [b.x + Math.min(b.width / 2, 220), b.y + b.height / 2];
  await page.evaluate(([l, t]) => { document.getElementById('hand').style.transform = `translate(${l}px,${t}px)`; }, [x, y]);
  await page.mouse.move(x, y, { steps: 6 });
  await rest(600);
  await page.mouse.click(x, y);
};

const cdp = await page.context().newCDPSession(page);
const frames = [];
cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => { frames.push([metadata.timestamp, data]); cdp.send('Page.screencastFrameAck', { sessionId }); });
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 95, maxWidth: W * 1.5, maxHeight: H * 1.5 });
await rest(500);
await press(f.locator('#words'));
await f.locator('#words').pressSequentially('quillo', { delay: 110 });
await f.locator('.subs label').nth(1).waitFor();
await rest(1300);
await press(f.locator('.searchbox button'));
await f.locator('.going').waitFor({ state: 'detached', timeout: 30000 });
await rest(2200);
const chosen = f.locator('.rows a', { hasText: 'raised the price again' }).first();
await press(chosen);
await f.locator('.reply .reply').first().waitFor();
await rest(1200);
await page.mouse.move(900, 500);
for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 36); await rest(60); }
await rest(1800);
await cdp.send('Page.stopScreencast');
await page.evaluate(() => document.getElementById('hand').remove());
await f.locator('.detail').evaluate((el) => { el.scrollTop = 0; });
await rest(300);
await page.screenshot({ path: path.join(tmp, 'still.png') });
await browser.close();
s.close();

frames.forEach(([, data], i) => writeFileSync(path.join(tmp, `${i}.jpg`), Buffer.from(data, 'base64')));
const listing = frames.map(([at], i) => `file '${i}.jpg'\nduration ${Math.max(0.01, (frames[i + 1]?.[0] ?? at + 1) - at).toFixed(3)}`).join('\n');
writeFileSync(path.join(tmp, 'frames.txt'), `${listing}\nfile '${frames.length - 1}.jpg'\n`);
const ffmpeg = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a], { cwd: tmp, stdio: 'inherit' });
const from = ['-f', 'concat', '-safe', '0', '-i', 'frames.txt'];
ffmpeg(...from, '-vf', `fps=30,scale=${W * 1.5}:-2,format=yuv420p`, '-c:v', 'libx264', '-crf', '24', '-preset', 'slow', '-movflags', '+faststart', path.join(site, 'img', 'reddit.mp4'));
ffmpeg(...from, '-vf', 'fps=10,scale=960:-2:flags=lanczos', '-c:v', 'libwebp_anim', '-quality', '72', '-compression_level', '6', '-loop', '0', path.join(site, 'img', 'reddit.webp'));
ffmpeg('-i', 'still.png', '-quality', '84', path.join(site, 'img', 'reddit-still.webp'));
console.log(`Filmed ${(frames.at(-1)[0] - frames[0][0]).toFixed(1)} seconds in ${frames.length} frames.`, tmp);

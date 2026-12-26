// Draws the pictures in docs/img, in light and dark: node scripts/diagrams.mjs [name …]
// First it photographs every screen of the real app, showing invented posts. Then it draws the diagrams around them.
// Needs Playwright, and Python with Pillow.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { serve } from './serve.mjs';
import { DIAGRAMS, page as sheet } from './diagrams/index.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.join(import.meta.dirname, '..');
const out = path.join(root, 'docs', 'img');
const tmp = mkdtempSync(path.join(tmpdir(), 'overheard-'));
mkdirSync(out, { recursive: true });
const only = process.argv.slice(2);
const wanted = (name) => !only.length || only.some((o) => name.startsWith(o));

const site = await serve();
const browser = await chromium.launch();
const webp = (from, to, quality) => execFileSync('python3', ['-c', 'import sys; from PIL import Image; q = int(sys.argv[3]); Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2], "WEBP", quality=q or 100, lossless=q == 0, method=6)', from, to, String(quality)]);

/** The archive's answers, invented: it's up, and it knows a few subreddits. */
const subs = [['quillo', 3100], ['QuilloTips', 420], ['QuilloAndroid', 260]].map(([display_name, subscribers]) => ({ display_name, subscribers, over18: false }));
const reply = (u) => {
  if (!u.host.startsWith('arctic')) return { posts: [], hits: [], results: [], comments: [], items: [] };
  if (u.pathname.endsWith('/subreddits/search')) return { data: subs.filter((s) => s.display_name.toLowerCase().startsWith((u.searchParams.get('subreddit_prefix') ?? '').toLowerCase())) };
  return { data: [{ id: 'a', title: 'x', selftext: '', subreddit: 'AskReddit', created_utc: Math.floor(Date.now() / 1000), author: 'x', score: 1, num_comments: 0 }] };
};

/** Each screen, and how to get to it. */
const SCREENS = {
  front: async (p) => { await p.goto(site.url); await p.waitForTimeout(500); },
  search: async (p) => { await p.goto(`${site.url}/app/`); await p.fill('#words', 'quillo'); await p.waitForSelector('.subs label'); await p.waitForTimeout(900); },
  whole: async (p) => { await p.goto(`${site.url}/app/`); await p.click('button:has-text("whole subreddits")'); await p.waitForTimeout(500); },
  files: async (p) => { await p.goto(`${site.url}/app/`); await p.click('button:has-text("Open files")'); await p.waitForTimeout(500); },
  posts: async (p) => { await p.goto(`${site.url}/app/#/sample`); await p.waitForSelector('.rows a'); await p.locator('.rows a').first().click(); await p.waitForSelector('.reply .reply'); await p.waitForTimeout(500); },
  overview: async (p) => { await SCREENS.posts(p); await p.evaluate(() => { location.hash = '#/results/overview'; }); await p.waitForTimeout(900); },
  report: async (p) => { await SCREENS.posts(p); await p.evaluate(() => { location.hash = '#/report'; }); await p.waitForTimeout(900); },
  video: async (p) => { await p.goto(`${site.url}/app/#/video`); await p.waitForTimeout(500); },
  settings: async (p) => { await p.goto(`${site.url}/app/#/settings`); await p.waitForTimeout(900); },
  phone: async (p) => { await p.setViewportSize({ width: 390, height: 780 }); await p.goto(`${site.url}/app/#/sample`); await p.waitForSelector('.rows a'); await p.waitForTimeout(500); },
};

for (const colorScheme of ['light', 'dark']) {
  const tail = colorScheme === 'dark' ? '-dark' : '';
  for (const [name, get] of Object.entries(SCREENS)) {
    if (!wanted(`screen-${name}`)) continue;
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5, colorScheme });
    await context.route((u) => u.host !== new URL(site.url).host, (r) => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(reply(new URL(r.request().url()))) }));
    const p = await context.newPage();
    await get(p);
    await p.evaluate(() => document.activeElement?.blur());
    await p.waitForTimeout(200);
    await p.screenshot({ path: path.join(tmp, 'x.png') });
    webp(path.join(tmp, 'x.png'), path.join(out, `screen-${name}${tail}.webp`), 84);
    await context.close();
  }
  for (const [name, draw] of Object.entries(DIAGRAMS)) {
    if (!wanted(name)) continue;
    const p = await browser.newPage({ deviceScaleFactor: 2, colorScheme });
    const shot = (screen) => `data:image/webp;base64,${readFileSync(path.join(out, `screen-${screen}${tail}.webp`)).toString('base64')}`;
    const { width, height, body } = draw(shot);
    await p.setViewportSize({ width, height });
    await p.goto(`${site.url}/robots.txt`);
    await p.setContent(sheet({ width, height, body, base: site.url }));
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(200);
    const cut = await p.evaluate(() => [...document.querySelectorAll('.box, .note')].filter((b) => b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1).map((b) => b.textContent.trim().slice(0, 40)));
    if (cut.length) console.warn(`${name}: these don't fit: ${cut.join(' | ')}`);
    await p.screenshot({ path: path.join(tmp, 'x.png') });
    webp(path.join(tmp, 'x.png'), path.join(out, `${name}${tail}.webp`), 0);
    await p.close();
  }
}
await browser.close();
site.close();

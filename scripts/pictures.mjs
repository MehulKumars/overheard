// Retake the front page's picture, the link preview and the icons. Needs Playwright and Python with Pillow.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const site = await serve();
const tmp = mkdtempSync(path.join(tmpdir(), 'overheard-'));
const out = path.join(import.meta.dirname, '..', 'site');
mkdirSync(path.join(out, 'img'), { recursive: true });
const browser = await chromium.launch();
const jobs = [];
for (const colorScheme of ['light', 'dark']) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5, colorScheme });
  await page.goto(`${site.url}/app/#/sample`);
  await page.waitForSelector('.rows a');
  await page.locator('.rows a').first().click();
  await page.waitForSelector('.reply .reply');
  await page.evaluate(() => document.activeElement.blur());
  await page.waitForTimeout(600);
  const f = path.join(tmp, `app-${colorScheme}.png`);
  await page.screenshot({ path: f });
  jobs.push([f, path.join(out, 'img', `app${colorScheme === 'dark' ? '-dark' : ''}.webp`)]);
  await page.close();
}
// The picture shown when someone shares a link.
const card = await browser.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: 'light' });
await card.goto(site.url);
await card.addStyleTag({ content: '.top nav, .hero .aside, .shot { display: none !important } .hero { padding: 5rem 0 } .hero h1 { font-size: 5rem } .hero p { font-size: 1.5rem } .searchbox:focus-within { border-color: var(--edge); box-shadow: none }' });
await card.waitForTimeout(500);
await card.screenshot({ path: path.join(out, 'img', 'card.png') });
for (const size of [192, 512]) {
  const p = await browser.newPage({ viewport: { width: size, height: size } });
  await p.goto(`${site.url}/privacy.html`);
  await p.evaluate(() => { document.body.replaceChildren(Object.assign(new Image(), { src: 'icon.svg', style: 'width:100%;display:block' })); document.body.style.background = '#ffe83d'; });
  await p.waitForTimeout(200);
  await p.screenshot({ path: path.join(out, `icon-${size}.png`) });
}
await browser.close();
site.close();
for (const [from, to] of jobs) execFileSync('python3', ['-c', 'import sys; from PIL import Image; Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2], "WEBP", quality=82, method=6)', from, to]);

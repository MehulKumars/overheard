// Retake the pictures used on the front page. Needs Playwright and Python with Pillow.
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
  const page = await browser.newPage({ viewport: { width: 1200, height: 760 }, deviceScaleFactor: 2, colorScheme });
  await page.goto(`${site.url}/app/#/collect`);
  await page.waitForSelector('.kinds');
  const shot = async (name) => { await page.waitForTimeout(600); const f = path.join(tmp, `${name}-${colorScheme}.png`); await page.screenshot({ path: f }); jobs.push([f, path.join(out, 'img', `${name}${colorScheme === 'dark' ? '-dark' : ''}.webp`)]); };
  await page.fill('#words', 'notes app OR note taking');
  await page.check('.kind:has-text("Reddit archive") input');
  // No live requests while taking pictures.
  await page.evaluate(() => { document.querySelector('#reddit-subs').value = 'NoteTaking, productivity'; });
  await page.evaluate(() => { document.querySelector('.note')?.remove(); document.activeElement.blur(); scrollTo(0, 0); });
  await shot('collect');
  await page.goto('about:blank');
  await page.goto(`${site.url}/app/#/sample`);
  await page.waitForSelector('.pens');
  await shot('signals');
  await page.goto(`${site.url}/app/#/brief`);
  await page.waitForSelector('.md blockquote');
  await page.fill('#b-title', 'What note-takers want');
  await page.fill('#b-q', 'Why are people leaving Quillo, and where do they go?');
  await page.evaluate(() => document.activeElement.blur());
  await shot('brief');
  await page.close();
}
const card = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await card.goto(site.url);
await card.addStyleTag({ content: '.bar-top nav, .hero .lead .stack, .live .help { display: none !important } .hero .lead { grid-template-columns: 1fr } .hero h1 { max-width: 18ch; font-size: 4rem } .hero { padding-top: .5rem } * { animation: none !important }' });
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

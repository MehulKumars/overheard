// Ask the real services, through the real app, whether everything still works.
// Set YOUTUBE_KEY to include YouTube. Exits with 1 if a source that should work doesn't.
import { createRequire } from 'node:module';
import { appendFileSync } from 'node:fs';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const site = process.env.SITE ? { url: process.env.SITE.replace(/\/$/, ''), close() {} } : await serve();
const browser = await chromium.launch();
const page = await browser.newPage();
const blocked = [];
page.on('console', (m) => { if (/CORS|Content Security/.test(m.text())) blocked.push(m.text().slice(0, 200)); });
const rows = [];
const jobs = [
  ['Reddit archive', 'sync', async () => { await page.fill('#reddit-subs', 'ObsidianMD'); await page.fill('#reddit-after', '2026-01-01'); await page.selectOption('#reddit-max', '100'); await page.selectOption('#reddit-threads', '10'); }],
  ['Hacker News', 'mechanical keyboard', async () => page.selectOption('#hackernews-max', '100')],
  ['Stack Exchange', 'battery drain', async () => page.fill('#stackexchange-site', 'android')],
  ['Lemmy', 'keyboard', async () => page.selectOption('#lemmy-max', '100')],
  ['GitHub issues', 'offline mode', async () => {}],
  ...(process.env.YOUTUBE_KEY ? [['YouTube comments', 'mechanical keyboard', async () => { await page.selectOption('#youtube-count', '5'); await page.fill('#yt-key', process.env.YOUTUBE_KEY); await page.click('text=Save key'); }]] : []),
];
for (const [name, words, prepare] of jobs) {
  // A fresh load each time, so one source can't affect the next.
  await page.goto('about:blank');
  await page.goto(`${site.url}/app/#/collect`);
  await page.waitForSelector('.kinds');
  for (const c of await page.locator('.kind input:checked').all()) await c.uncheck();
  await page.locator('.kind', { hasText: name }).locator('input').check();
  await page.fill('#words', words);
  await prepare();
  await page.click('form button[type=submit]');
  await page.waitForFunction(() => document.querySelector('.run') && !document.querySelector('.run progress'), null, { timeout: 240000 }).catch(() => {});
  const said = (await page.locator('.run p.small').first().innerText()).trim();
  rows.push([name, /^Added [\d,]+ item/.test(said), said]);
  console.log(name.padEnd(18), said);
}
await page.goto('about:blank');
await page.goto(`${site.url}/app/#/settings`);
await page.click('#check');
await page.waitForFunction(() => !document.querySelector('#check').disabled, null, { timeout: 60000 }).catch(() => {});
console.log(`\n${(await page.locator('.runs').innerText()).replace(/\n+/g, '\n')}`);
await page.goto(`${site.url}/app/#/signals`);
await page.waitForSelector('.pens');
console.log(`\n${(await page.locator('.pens').innerText()).replace(/\n/g, ' ')}`);
if (blocked.length) console.log('\nBlocked:', blocked);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `| Source | Works | Result |\n| --- | --- | --- |\n${rows.map(([n, ok, s]) => `| ${n} | ${ok ? 'yes' : '**no**'} | ${s} |`).join('\n')}\n`);
await browser.close();
site.close();
process.exitCode = rows.some((r) => !r[1]) ? 1 : 0;

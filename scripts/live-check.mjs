// Ask the real services, through the real app, whether everything still works.
// Set YOUTUBE_KEY to include YouTube. Exits with 1 if a source fails, unless the Reddit archive itself is down.
import { createRequire } from 'node:module';
import { appendFileSync } from 'node:fs';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const site = process.env.SITE ? { url: process.env.SITE.replace(/\/$/, ''), close() {} } : await serve();
const browser = await chromium.launch();
const page = await browser.newPage();
const blocked = [];
page.on('console', (m) => { if (/CORS|Content Security/.test(m.text())) blocked.push(m.text().slice(0, 200)); });
// When a service refuses, its own words are the quickest way to see whose fault it is.
page.on('response', async (r) => { if (!r.url().startsWith(site.url) && r.status() >= 400) console.log(`  ${r.status()} ${r.url().replace(/key=[^&]+/, 'key=…')}\n      ${(await r.text().catch(() => '')).slice(0, 300)}`); });
page.on('requestfailed', (r) => { if (!r.url().startsWith(site.url)) console.log(`  failed: ${r.failure()?.errorText} ${r.url().replace(/key=[^&]+/, 'key=…')}`); });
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
let archiveDown = false;
if (!rows[0][1]) {
  archiveDown = true;
  // Is it us or them? Ask the archive for the examples in its own documentation, without the app involved.
  console.log('\nThe Reddit archive failed, so trying the examples from its documentation:');
  for (const path of ['posts/ids?ids=ei30r4,eitwb3', 'posts/search?sort=asc&after=2019-12-30&subreddit=worldnews&title=wuhan&limit=10', 'subreddits/search?subreddit_prefix=ask']) {
    const t = Date.now();
    const said = await fetch(`https://arctic-shift.photon-reddit.com/api/${path}`, { signal: AbortSignal.timeout(60000) }).then(async (r) => `${r.status} ${(await r.text()).slice(0, 160)}`, (e) => `no reply (${e.cause?.code ?? e.name})`);
    if (said.startsWith('200')) archiveDown = false;
    console.log(`  ${path}\n      ${said} [${((Date.now() - t) / 1000).toFixed(1)}s]`);
  }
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
// An outage at the archive isn't something this project can fix, so it's a warning rather than a failure.
if (archiveDown) console.log('::warning::The Reddit archive is down: it refuses the examples in its own documentation too.');
process.exitCode = rows.some((r) => !r[1] && !(archiveDown && r[0] === 'Reddit archive')) ? 1 : 0;

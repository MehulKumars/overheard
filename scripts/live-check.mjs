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
const hidden = new Map();
page.on('requestfailed', (r) => { if (!r.url().startsWith(site.url)) { hidden.set(new URL(r.url()).host, r.url()); console.log(`  failed: ${r.failure()?.errorText} ${r.url().replace(/key=[^&]+/, 'key=…')}`); } });
const rows = [];
const jobs = [
  ['Reddit', 'obsidian', async () => {}],
  ['Bluesky', 'handshake ai', async () => {}],
  ['Hacker News', 'mechanical keyboard', async () => {}],
  ['App Store', 'handshake', async () => {}],
  ['Lemmy', 'keyboard', async () => {}],
  ['Stack Exchange', 'battery drain', async () => { await page.click('text=More options'); await page.fill('#site', 'android'); }],
  ['GitHub', 'offline mode', async () => {}],
  ...(process.env.YOUTUBE_KEY ? [['YouTube', 'mechanical keyboard', async () => {}]] : []),
];
const platform = (name) => page.locator('.ask > .platforms label', { hasText: name });
const finish = async (name) => {
  const began = Date.now();
  await page.waitForSelector('.results');
  await page.waitForFunction(() => !document.querySelector('.going'), null, { timeout: 400000 }).catch(() => {});
  const took = ((Date.now() - began) / 1000).toFixed(1);
  await page.waitForTimeout(800);
  const said = (await page.locator('.notes').innerText()).replace(/\s+/g, ' ').trim();
  const [n, newest] = await page.evaluate(() => [Number(document.querySelector('.narrow option').textContent.match(/\(([\d,]+)\)/)[1].replaceAll(',', '')), document.querySelector('.rows time')?.innerText]);
  const text = [`${n} conversations`, newest && `newest ${newest}`, `${took}s`, said].filter(Boolean).join(' | ');
  rows.push([name, n > 0 && !/isn't answering|refused|is down|limit/.test(said), text]);
  console.log(name.padEnd(24), text);
};
for (const [name, words, prepare] of jobs) {
  // A fresh load each time, so one source can't affect the next.
  await page.goto('about:blank');
  await page.goto(`${site.url}/app/`);
  await page.waitForSelector('#words');
  while (await page.locator('.ask > .platforms input:checked').count()) await page.locator('.ask > .platforms input:checked').first().uncheck();
  await platform(name).click();
  if (name === 'YouTube') { await page.fill('#yt-key', process.env.YOUTUBE_KEY); await page.click('dialog button:has-text("Connect")'); await page.waitForFunction(() => document.querySelector('.ask > .platforms input:checked')); }
  await page.fill('#words', words);
  await prepare();
  await page.click('.searchbox button');
  await finish(name);
}
// A whole community, with replies to replies.
await page.goto('about:blank');
await page.goto(`${site.url}/app/`);
await page.click('button:has-text("Get whole subreddits")');
await page.fill('#whole', 'mechanical_keyboards@programming.dev');
await page.selectOption('select[aria-label="How far back"]', '');
await page.click('.searchbox button');
await finish('A whole Lemmy community');
await page.selectOption('select[aria-label="Order"]', 'discussed');
await page.waitForTimeout(800);
await page.locator('.rows a').first().click();
await page.waitForSelector('.reply');
console.log('  deepest reply shown:', await page.evaluate(() => Math.max(...[...document.querySelectorAll('.reply')].map((r) => { let d = 0; for (let e = r; e; e = e.parentElement) if (e.classList.contains('reply')) d++; return d; }))), 'levels');

// A browser hides replies that lack permission headers, which includes most "slow down" pages. Ask again without one.
const refused = new Set();
for (const [host, link] of hidden) {
  const r = await fetch(link, { headers: { 'user-agent': 'overheard-live-check' }, signal: AbortSignal.timeout(30000) }).catch((e) => ({ status: `no reply (${e.cause?.code ?? e.name})`, headers: new Headers(), text: async () => '' }));
  if ([403, 429].includes(r.status)) refused.add(host);
  console.log(`\nOutside the browser, ${host} says ${r.status}; allow-origin: ${r.headers.get('access-control-allow-origin')}; remaining: ${r.headers.get('x-ratelimit-remaining')}\n      ${(await r.text()).replace(/\s+/g, ' ').slice(0, 300)}`);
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
console.log(`\n${(await page.locator('.page .full .platform').allInnerTexts()).map((t) => t.replace(/\n+/g, ': ')).join('\n')}`);
if (blocked.length) console.log('\nBlocked:', blocked);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `| Source | Works | Result |\n| --- | --- | --- |\n${rows.map(([n, ok, s]) => `| ${n} | ${ok ? 'yes' : '**no**'} | ${s} |`).join('\n')}\n`);
await browser.close();
site.close();
// An outage at the archive isn't something this project can fix, so it's a warning rather than a failure.
if (archiveDown) console.log('::warning::The Reddit archive is down: it refuses the examples in its own documentation too.');
// Test machines share addresses, so a used-up hourly limit is somebody else's doing.
process.exitCode = rows.some((r) => !r[1] && !(archiveDown && r[0] === 'Reddit') && !/request limit is used up/.test(r[2]) && !(r[0] === 'GitHub' && refused.has('api.github.com'))) ? 1 : 0;

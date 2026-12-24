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
  ['Reddit', 'sync', async () => page.fill('#subs', 'ObsidianMD')],
  ['Hacker News', 'mechanical keyboard', async () => {}],
  ['Stack Exchange', 'battery drain', async () => { await page.click('text=More options'); await page.fill('#site', 'android'); }],
  ['Lemmy', 'keyboard', async () => {}],
  ['GitHub', 'offline mode', async () => {}],
  ...(process.env.YOUTUBE_KEY ? [['YouTube', 'mechanical keyboard', async () => { await page.fill('#yt-key', process.env.YOUTUBE_KEY); await page.click('text=Save key'); await page.waitForSelector('#videos'); }]] : []),
];
const finish = async (name) => {
  await page.waitForSelector('#head:not([hidden])');
  await page.waitForFunction(() => !document.querySelector('.job.running'), null, { timeout: 400000 }).catch(() => {});
  const jobText = await page.locator('.job').allInnerTexts();
  const said = [(await page.locator('#head h1 + p').innerText()).trim(), ...jobText.map((t) => t.replace(/\s+/g, ' '))].join(' | ');
  rows.push([name, /^[1-9][\d,]* posts? /.test(said) && !jobText.length, said]);
  console.log(name.padEnd(24), said);
};
for (const [name, words, prepare] of jobs) {
  // A fresh load each time, so one source can't affect the next.
  await page.goto('about:blank');
  await page.goto(`${site.url}/app/`);
  await page.waitForSelector('#words');
  while (await page.locator('.chip input:checked').count()) await page.locator('.chip input:checked').first().uncheck();
  await page.locator('.chip', { hasText: name }).locator('input').check();
  await page.fill('#words', words);
  await page.selectOption('.quiet select[aria-label="How many"]', '100');
  await prepare();
  await page.click('.searchbox button');
  await finish(name);
}
// A whole community, with replies to replies.
await page.goto('about:blank');
await page.goto(`${site.url}/app/`);
await page.click('button:has-text("Whole subreddit")');
await page.locator('.chip', { hasText: 'Lemmy' }).click();
await page.fill('#whole', 'mechanical_keyboards@programming.dev');
await page.selectOption('.quiet select', '');
await page.click('button:has-text("Get this community")');
await finish('A whole Lemmy community');
await page.selectOption('select[aria-label="Order"]', 'discussed').catch(() => {});
await page.waitForTimeout(1500);
await page.locator('.acts button:has-text("Show")').first().click().catch(() => {});
await page.waitForTimeout(800);
console.log('  deepest reply shown:', await page.evaluate(() => { let max = 0; for (const r of document.querySelectorAll('.reply')) { let d = 0; for (let e = r; e; e = e.parentElement) if (e.classList.contains('reply')) d++; max = Math.max(max, d); } return max; }), 'levels');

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
console.log(`\n${(await page.locator('.runs').innerText()).replace(/\n+/g, '\n')}`);
await page.goto(`${site.url}/app/#/highlights`);
await page.waitForSelector('.pens');
console.log(`\n${(await page.locator('.pens').innerText()).replace(/\n/g, ' ')}`);
if (blocked.length) console.log('\nBlocked:', blocked);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `| Source | Works | Result |\n| --- | --- | --- |\n${rows.map(([n, ok, s]) => `| ${n} | ${ok ? 'yes' : '**no**'} | ${s} |`).join('\n')}\n`);
await browser.close();
site.close();
// An outage at the archive isn't something this project can fix, so it's a warning rather than a failure.
if (archiveDown) console.log('::warning::The Reddit archive is down: it refuses the examples in its own documentation too.');
// Test machines share addresses, so a used-up hourly limit is somebody else's doing.
process.exitCode = rows.some((r) => !r[1] && !(archiveDown && r[0] === 'Reddit') && !/request limit is used up/.test(r[2]) && !(r[0] === 'GitHub' && refused.has('api.github.com'))) ? 1 : 0;

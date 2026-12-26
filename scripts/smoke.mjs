// Open the site in a real browser and make sure it works:
// BROWSER=firefox node scripts/smoke.mjs   (chromium, firefox or webkit, which is Safari's engine)
// Tries this copy, or the published one when SITE is set.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const kind = process.env.BROWSER || 'chromium';
const engine = createRequire(import.meta.url)('playwright')[kind];
const local = process.env.SITE ? null : await serve();
const site = (local?.url ?? process.env.SITE).replace(/\/$/, '');
const browser = await engine.launch();
console.log(`${kind} ${browser.version()} on ${site}`);
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
const problems = [];
// The Reddit archive being down is announced on screen, and isn't this site's fault.
const theirs = (t) => /arctic-shift|Access-Control-Allow-Origin/.test(t) || (/Failed to load resource|due to access control checks|Cross-Origin/i.test(t) && !t.includes(site));
page.on('pageerror', (e) => problems.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !theirs(`${m.text()} ${m.location().url}`)) problems.push(m.text()); });
page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(site)) problems.push(`${r.status()} ${r.url()}`); });
const step = (s) => console.log(`ok  ${s}`);
const finished = () => page.waitForFunction(() => !document.querySelector('.going'), null, { timeout: 120000 });

await page.goto(`${site}/`);
assert.match(await page.locator('h1').innerText(), /See what people\s+really say/);
for (const img of await page.locator('img').all()) { await img.scrollIntoViewIfNeeded(); assert.ok(await img.evaluate((i) => i.decode().then(() => i.naturalWidth > 0))); }
step('the front page and its picture load');
const text = async (file) => { const r = await context.request.get(`${site}/${file}`); assert.equal(r.status(), 200, file); return r.text(); };
assert.match(await text('llms.txt'), /^# Overheard\n/);
for (const f of ['index.md', 'privacy.md', 'robots.txt', 'sitemap.xml']) await text(f);
if (process.env.SITE) for (const [f, size] of [['downloads/overheard-mcp.mjs', 1e6], ['downloads/overheard.mcpb', 4e5]]) { const r = await context.request.get(`${site}/${f}`); assert.equal(r.status(), 200, f); assert.ok((await r.body()).length > size, f); }
step('assistants find their files');
await page.goto(`${site}/privacy.html`);
assert.equal(await page.locator('h1').innerText(), 'Privacy');
await page.goto(`${site}/app/#/sample`);
await page.waitForSelector('.rows a');
assert.match(await page.locator('.narrow option').first().textContent(), /\(24\)/);
await page.waitForSelector('.overview .saying');
await page.locator('.rows a').first().click();
await page.waitForSelector('.reply .reply');
step('the app opens the example, a conversation and its nested replies');
await page.goto(`${site}/app/#/report`);
await page.waitForSelector('.md blockquote');
step('a report is written');
await page.reload();
await page.waitForSelector('.md blockquote');
step('the search is still there after a reload');
await page.goto(`${site}/`);
await page.fill('#ask', 'mechanical keyboard');
await page.click('.searchbox button');
await page.waitForSelector('.rows a', { timeout: 60000 });
await finished();
const found = await page.locator('.rows a').count();
assert.ok(found > 10, `only ${found} posts`);
step(`a real search from the front page finds ${await page.locator('.narrow option').first().textContent()}`);
assert.deepEqual(problems, []);
if (kind === 'chromium' && site.startsWith('https:')) {
  // Playwright can only take Chromium properly offline.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(async () => (await caches.keys()).length > 0);
  await page.goto(`${site}/app/#/report`);
  await page.reload();
  await page.waitForSelector('.md blockquote');
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('.md blockquote');
  await page.goto(`${site}/app/#/results`);
  await page.waitForSelector('.rows a');
  step('it all still works offline');
}
await browser.close();
local?.close();

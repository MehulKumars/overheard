// Open the published site in a real browser and make sure it works:
// SITE=https://… BROWSER=firefox node scripts/smoke.mjs   (chromium, firefox or webkit, which is Safari's engine)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const kind = process.env.BROWSER || 'chromium';
const engine = createRequire(import.meta.url)('playwright')[kind];
const site = (process.env.SITE ?? '').replace(/\/$/, '');
assert.match(site, /^https:/, 'Set SITE to the published address');
const browser = await engine.launch();
console.log(`${kind} ${browser.version()}`);
const context = await browser.newContext();
const page = await context.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
const step = (s) => console.log(`ok  ${s}`);

await page.goto(`${site}/`);
assert.match(await page.locator('h1').innerText(), /with receipts/);
await page.fill('.live textarea', 'Is there a way to stop it? It keeps crashing.');
await page.waitForSelector('.live mark.complaint');
step('front page loads and its demo marks text');
for (const img of await page.locator('img').all()) { await img.scrollIntoViewIfNeeded(); assert.ok(await img.evaluate((i) => i.decode().then(() => i.naturalWidth > 0))); }
step('pictures load');
await page.goto(`${site}/privacy.html`);
assert.equal(await page.locator('h1').innerText(), 'Privacy');
await page.goto(`${site}/app/#/sample`);
await page.waitForSelector('.pens');
assert.match(await page.locator('#nav').innerText(), /86/);
step('the app starts and opens the sample');
await page.goto(`${site}/app/#/brief`);
await page.waitForSelector('.md blockquote');
step('a brief is written');
await page.reload();
await page.waitForSelector('.md blockquote');
assert.match(await page.locator('#nav').innerText(), /86/);
step('the collection is still there after a reload');
await page.goto(`${site}/app/#/collect`);
await page.waitForSelector('.kinds');
for (const c of await page.locator('.kind input:checked').all()) await c.uncheck();
await page.locator('.kind', { hasText: 'Hacker News' }).locator('input').check();
await page.fill('#words', 'mechanical keyboard');
await page.selectOption('#hackernews-max', '100');
await page.selectOption('#hackernews-threads', '0');
await page.click('form button[type=submit]');
await page.waitForSelector('text=/Added \\d+ items/', { timeout: 60000 });
step('a real search on Hacker News comes back');
assert.deepEqual(problems, []);
if (kind !== 'chromium') { await browser.close(); process.exit(0); }
// Playwright can only take Chromium properly offline.
await page.evaluate(() => navigator.serviceWorker.ready);
await page.waitForFunction(async () => (await caches.keys()).length > 0);
await page.goto(`${site}/app/#/brief`);
await page.reload();
await page.waitForSelector('.md blockquote');
await context.setOffline(true);
await page.reload();
await page.waitForSelector('.md blockquote');
await page.goto(`${site}/app/#/trends`);
await page.waitForSelector('.chart svg');
step('it all still works offline, with the collection intact');
await browser.close();

// Run a real search through the app and print what a person would see:
// WORDS="handshake ai|HAI" SITE=https://… node scripts/ask.mjs
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const site = process.env.SITE ? { url: process.env.SITE.replace(/\/$/, ''), close() {} } : await serve();
const browser = await chromium.launch();
for (const words of (process.env.WORDS || 'handshake ai').split('|')) {
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 }, colorScheme: 'dark' })).newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  await page.goto(`${site.url}/app/`);
  await page.waitForSelector('#words');
  for (const name of (process.env.PLATFORMS || '').split(',').filter(Boolean)) await page.locator('.platforms label', { hasText: name }).locator('input').check({ force: true });
  await page.fill('#words', words);
  const began = Date.now();
  await page.click('.searchbox button');
  await page.waitForSelector('.side');
  const first = await page.waitForSelector('.rows a', { timeout: 60000 }).then(() => Date.now() - began, () => null);
  await page.waitForFunction(() => !document.querySelector('.going'), null, { timeout: 300000 });
  await page.waitForTimeout(1500);
  console.log(`\n=== “${words}”: first post after ${first} ms, finished after ${Date.now() - began} ms`);
  console.log((await page.locator('.detail').innerText()).replace(/\n+/g, '\n').slice(0, 2600));
  console.log('--- notes:', (await page.locator('.notes').innerText()).replace(/\n+/g, ' / '));
  console.log('--- list:\n' + (await page.locator('.rows a').evaluateAll((all) => all.slice(0, 25).map((a) => a.innerText.replace(/\n+/g, ' | ').slice(0, 230)).join('\n'))));
  console.log('--- foot:', (await page.locator('.foot').innerText()).replace(/\n+/g, ' '));
  await page.locator('.rows a').first().click().catch(() => {});
  await page.waitForTimeout(2500);
  console.log('--- first one opened:\n' + (await page.locator('.detail').innerText()).replace(/\n+/g, '\n').slice(0, 900));
}
await browser.close();
site.close();

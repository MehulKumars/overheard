// Run one real search through the app and print what a person would see:
// WORDS="handshake ai" PLATFORMS="Hacker News,Lemmy" SUBS="" SITE=https://… node scripts/ask.mjs
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const site = process.env.SITE ? { url: process.env.SITE.replace(/\/$/, ''), close() {} } : await serve();
const browser = await chromium.launch();
for (const words of (process.env.WORDS || 'handshake ai').split('|')) {
  for (const name of (process.env.PLATFORMS || 'Hacker News,Lemmy').split(',')) {
    const page = await browser.newPage();
    await page.goto(`${site.url}/app/`);
    await page.waitForSelector('#words');
    while (await page.locator('.chip input:checked').count()) await page.locator('.chip input:checked').first().uncheck();
    await page.locator('.chip', { hasText: name }).locator('input').check();
    await page.fill('#words', words);
    if (name === 'Reddit') await page.fill('#subs', process.env.SUBS || 'handshake');
    await page.click('.searchbox button');
    await page.waitForSelector('#head:not([hidden])');
    await page.waitForFunction(() => !document.querySelector('.job.running'), null, { timeout: 300000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const seen = await page.evaluate(() => [...document.querySelectorAll('.quote')].slice(0, 14).map((q) => `${q.querySelector('.foot')?.innerText.replace(/\n/g, ' ')} | ${(q.querySelector('h2') ?? q.querySelector('.said'))?.innerText.slice(0, 110)}`));
    const about = await page.evaluate(async (w) => {
      const { app } = await import('../js/state.js');
      const n = async (q) => (await app.engine.call('search', { q, limit: 1 })).total;
      return { everything: await n(''), posts: await n('is:post'), withAllWords: await n(w), asPhrase: await n(`"${w}"`), postsWithAllWords: await n(`${w} is:post`), last30days: await n('after:30d'), last30daysWithWords: await n(`${w} after:30d`) };
    }, words);
    console.log(`\n=== “${words}” on ${name}\n${(await page.locator('#head p').first().innerText())}\n${JSON.stringify(about)}\n${seen.join('\n')}`);
    await page.close();
  }
}
await browser.close();
site.close();

// Drives the built app in a real browser, inside a frame like Reddit's, with Reddit's own library underneath.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeAll, stage } from './stage.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
let browser;
before(async () => { browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined }); });
// A test that fails partway leaves its stage up.
after(async () => { await browser?.close(); closeAll(); });

async function open(options = {}, { expect = [], setup } = {}) {
  const s = await stage(options);
  setup?.(s);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !expect.some((x) => m.text().includes(x))) problems.push(m.text()); });
  // Reddit's script loads two helpers of its own. Nothing else may leave the page.
  const outside = [];
  await context.route((u) => u.origin !== s.url, (r) => { outside.push(r.request().url()); return r.fulfill({ contentType: 'text/javascript', body: '' }); });
  page.setDefaultTimeout(60000);
  await page.goto(`${s.url}/full`);
  const f = page.frameLocator('iframe');
  await f.locator('#words').waitFor();
  // The last posts are drawn just after the search ends. Wait until nothing on screen has changed for a while, however slow this computer is.
  const still = async (what, quiet = 700) => {
    let last = null;
    for (let since = Date.now(), end = since + 45000; ;) {
      const seen = await f.locator(what).first().innerText().catch(() => null);
      if (seen !== last) { last = seen; since = Date.now(); } else if (seen !== null && Date.now() - since > quiet) return;
      assert.ok(Date.now() < end, `${what} never settled`);
      await page.waitForTimeout(60);
    }
  };
  const settled = async () => { await f.locator('.results').waitFor(); await f.locator('.going').waitFor({ state: 'detached', timeout: 60000 }); await still('.results'); };
  const titles = () => f.locator('.rows a .title').allInnerTexts();
  return { ...s, page, f, still, settled, titles, done: async () => { assert.deepEqual(problems, []); assert.deepEqual(outside.filter((u) => !u.startsWith('https://webview.devvit.net/')), []); await context.close(); s.close(); } };
}
const count = async (f) => Number(/([\d,]+) conversations?/.exec(await f.locator('.overview .lead').innerText())[1].replaceAll(',', ''));

test('Reddit\'s own tool accepts the app', () => {
  const here = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const config = JSON.parse(readFileSync(path.join(here, 'devvit.json'), 'utf8'));
  assert.equal(config.permissions.http.enable, false, 'no outside connections');
  // It gets its real name when it's registered.
  writeFileSync(path.join(here, 'dist', 'named.json'), JSON.stringify({ ...config, name: 'overheard-check' }));
  const said = execFileSync(process.execPath, [path.join(here, 'node_modules', 'devvit', 'bin', 'devvit.js'), 'bundle', 'actor', 'overheard-check', '--config', 'dist/named.json'], { cwd: here, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, DEVVIT_DISABLE_METRICS: '1' } });
  assert.match(said, /Successfully bundled/);
});

test('the server reads Reddit, and leaves names behind', async () => {
  const s = await stage();
  const ask = async (route, q) => { const r = await s.api(route, { salt: 'a', ...q }); return { status: r.status, body: await r.json() }; };
  const found = await ask('find', { q: '"handshake ai"', sort: 'new', time: 'all' });
  assert.equal(found.status, 200);
  assert.ok(found.body.posts.length > 40);
  assert.ok(found.body.posts.every((p) => /^([0-9a-f]{16}|AutoModerator|\[deleted\])$/.test(p.author)), 'names are codes');
  assert.ok(!found.body.posts.some((p) => /deleted by its author|adults only/.test(p.title)), 'deleted and adult posts stay out');
  assert.ok(!JSON.stringify(found.body).includes('person_'));
  const other = await s.api('find', { salt: 'b', q: '"handshake ai"', sort: 'new', time: 'all' }).then((r) => r.json());
  assert.notEqual(other.posts[0].author, found.body.posts[0].author, 'codes from two searches can\'t be matched up');

  const all = await ask('replies', { of: [{ post: `t3_${s.w.big.id}` }], deep: true });
  const ids = new Set(all.body.comments.map((c) => c.id));
  assert.equal(ids.size, 1301, 'every reply that still exists');
  assert.ok(all.body.comments.every((c) => c.parent_id === c.link_id || ids.has(c.parent_id)), 'every reply has the one it answers');
  assert.deepEqual([all.body.more, all.body.failed], [[], []]);

  for (const [route, q, status, says] of [
    ['posts', { sub: 'closed_club' }, 403, /private/], ['posts', { sub: 'no_such_place' }, 404, /doesn't exist/], ['posts', { sub: 'a/../b' }, 400, /subreddit name/],
    ['posts', { sub: 'jobs', after: 'x' }, 400, /post/], ['find', { q: ' ' }, 400, /nothing to search/], ['replies', { of: [] }, 400, /1 to 50/], ['nowhere', {}, 404, /nothing here/],
  ]) { const r = await ask(route, q); assert.equal(r.status, status, route); assert.match(r.body.error, says); }
  assert.deepEqual((await ask('places', { names: ['jobs', 'closed_club', 'zzzz', '../x'] })).body.places.map((p) => p.name), ['jobs']);
  s.close();
});

test('the post opens the app at full size', async () => {
  const { page, f, url, done } = await open();
  await page.goto(url);
  await f.locator('#open').click();
  await page.waitForURL('**/full');
  await f.locator('#words').waitFor();
  await done();
});

test('typing a topic finds its subreddits, then live posts, newest first', async () => {
  const { page, f, settled, titles, w, done } = await open();
  await f.locator('#words').fill('handshake ai');
  await f.locator('.subs label:has-text("r/joinhandshakeai")').waitFor();
  const chips = await f.locator('.subs label').evaluateAll((all) => all.map((l) => [l.innerText.replace(/\s+[\d.]+[KM]?$/, ''), l.querySelector('input').checked]));
  assert.deepEqual(chips.slice(0, 2), [['All of Reddit', true], ['r/joinhandshakeai', true]]);
  assert.ok(chips.some(([n, on]) => n === 'r/jobs' && !on), 'places where it comes up are offered');
  assert.ok(!chips.some(([n]) => /networking/.test(n)), 'look-alikes are not');
  await f.locator('#words').press('Enter');
  await settled();
  const first = await titles();
  assert.match(first[0], /\(0\)$/, 'the newest post is on top');
  assert.ok(first.some((t) => /^Handshake AI:/.test(t)), 'mentions elsewhere are there too');
  assert.ok(!first.some((t) => /TLS|Weekly/.test(t)));
  await f.locator('#filter').fill('megathread');
  await f.locator('.rows a', { hasText: 'megathread' }).click();
  // The search brings the first 500 replies. Opening the conversation brings the rest.
  await f.locator('.replies-head h2', { hasText: '1,300 replies' }).waitFor();
  assert.ok(await f.locator('.tree .kids .kids .kids .kids .kids .reply').count() > 0, 'replies to replies, deep down');
  assert.ok(w.big);
  await f.locator('a:has-text("Open on Reddit")').click();
  // The frame posts a message to the page around it, which arrives a moment later.
  const sent = await page.waitForFunction(() => window.sent.find((x) => x.navigateToUrl)?.navigateToUrl.url).then((x) => x.jsonValue());
  assert.match(sent, /^https:\/\/www\.reddit\.com\/r\/WFHJobs\/comments\//, 'links open through Reddit');
  await done();
});

test('only the places chosen are searched', async () => {
  const { f, settled, titles, calls, done } = await open();
  await f.locator('#words').fill('handshake ai');
  await f.locator('.subs label:has-text("r/jobs")').waitFor();
  await f.locator('.subs label:has-text("All of Reddit") input').uncheck();
  await f.locator('.subs label:has-text("r/joinhandshakeai") input').uncheck();
  await f.locator('#words').press('Enter');
  assert.match(await f.locator('#problem').innerText(), /Choose at least one place/);
  await f.locator('.subs label:has-text("r/jobs") input').check();
  const before = calls.length;
  await f.locator('.searchbox button').click();
  await settled();
  assert.ok((await titles()).every((t) => /Handshake ?AI/i.test(t)));
  assert.ok(calls.slice(before).filter((c) => c.call === 'SearchPosts').every((c) => c.request.restrictSr && c.request.subreddit === 'jobs'));
  await done();
});

test('a whole subreddit: every post in the period and every reply', async () => {
  const { page, f, settled, w, done } = await open();
  await f.locator('button:has-text("Get whole subreddits")').click();
  await f.locator('#whole').fill('r/MechanicalKeyboards');
  await f.locator('.settings select').selectOption('30');
  await f.locator('.searchbox button').click();
  await settled();
  const start = Date.parse(new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)) / 1000;
  const expected = w.posts.filter((p) => p.subreddit === 'MechanicalKeyboards' && p.createdUtc >= start).length;
  assert.equal(await count(f), expected);
  assert.equal(await f.locator('.trouble').count(), 0);
  await f.locator('.rows a').first().click();
  await f.locator('.reply', { hasText: 'What switches?' }).waitFor();
  await done();
});

test('a busy subreddit says how far back Reddit goes', async () => {
  const { f, settled, w, done } = await open();
  await f.locator('#words').fill('r/joinhandshakeai');
  await f.locator('#words').press('Enter');
  await settled();
  // A month fits in Reddit's list, so there's nothing to explain.
  assert.equal(await f.locator('.trouble').count(), 0);
  await f.locator('.brand').click();
  await f.locator('button:has-text("Get whole subreddits")').click();
  await f.locator('#whole').fill('joinhandshakeai');
  await f.locator('.settings select').selectOption('365');
  await f.locator('.searchbox button').click();
  await settled();
  const mine = w.posts.filter((p) => p.subreddit === 'joinhandshakeai');
  const back = new Date(mine[999].createdUtc * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  assert.ok((await f.locator('.trouble').innerText()).includes(`goes back to ${back}`));
  assert.ok(await count(f) > 1000, 'the most voted older posts are added');
  await done();
});

test('chosen dates are kept to', async () => {
  const { f, settled, done } = await open();
  await f.locator('button:has-text("Get whole subreddits")').click();
  await f.locator('#whole').fill('r/MechanicalKeyboards');
  await f.locator('.settings select').selectOption('pick');
  const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  await f.locator('.dates input').nth(0).fill(day(20));
  await f.locator('.dates input').nth(1).fill(day(10));
  await f.locator('.searchbox button').click();
  await settled();
  const n = await count(f);
  assert.ok(n >= 25 && n <= 28, `${n} posts in 11 days at one every 9.6 hours`);
  await done();
});

test('private and missing subreddits are explained, and the rest still arrives', async () => {
  const { f, settled, titles, done } = await open({}, { expect: ['403', '404'] });
  await f.locator('#words').fill('r/closed_club');
  await f.locator('#words').press('Enter');
  await settled();
  assert.match(await f.locator('.trouble').innerText(), /r\/closed_club is private/);
  await f.locator('.brand').click();
  await f.locator('#words').fill('handshake ai');
  await f.locator('.subs button:has-text("Add one")').click();
  await f.locator('.subs input[type=text]').fill('r/no_such_place');
  await f.locator('.subs input[type=text]').press('Enter');
  await f.locator('#words').press('Enter');
  await settled();
  assert.match(await f.locator('.trouble').innerText(), /r\/no_such_place doesn't exist/);
  assert.ok((await titles()).length > 10);
  await done();
});

test('when Reddit is busy it waits and carries on', async () => {
  let busy = 3;
  const { f, settled, titles, done } = await open({}, { expect: ['429'], setup: (s) => { s.w.trouble = (call) => { if (call === 'SearchPosts' && busy-- > 0) throw new Error('8 RESOURCE_EXHAUSTED: rate limit'); }; } });
  await f.locator('#words').fill('handshake ai');
  await f.locator('#words').press('Enter');
  await settled();
  assert.deepEqual(await f.locator('.trouble').allInnerTexts(), []);
  assert.ok((await titles()).length > 10);
  await done();
});

test('nothing anyone wrote is stored, and a past search is read again', async () => {
  const { page, f, still, settled, titles, w, done } = await open();
  await f.locator('#words').fill('handshake ai');
  await f.locator('#words').press('Enter');
  await settled();
  await f.locator('.rows a', { hasText: 'Handshake AI:' }).first().click();
  await f.locator('.reader header .tool:has-text("Keep")').click();
  await f.locator('.reader header .tool:has-text("Kept")').waitFor();
  const text = await f.locator('.reader h1').innerText();
  const stored = await f.locator('body').evaluate(async () => ({ local: JSON.stringify({ ...localStorage }), session: JSON.stringify({ ...sessionStorage }), db: (await indexedDB.databases()).length, caches: (await caches.keys()).length }));
  assert.ok(stored.local.includes('handshake ai'), 'the search is');
  assert.ok(!stored.local.includes(text.slice(14, 40)) && !/Started last month|person_/.test(stored.local));
  assert.deepEqual([stored.session, stored.db, stored.caches], ['{}', 0, 0]);
  // The post is deleted on Reddit. Coming back, it's gone here too.
  const gone = w.posts.find((p) => p.title === 'Handshake AI megathread');
  w.posts.splice(w.posts.indexOf(gone), 1);
  await page.reload();
  await f.locator('.recent .open', { hasText: 'handshake ai' }).click();
  await settled();
  assert.ok((await titles()).length > 10);
  await f.locator('#filter').fill('megathread');
  await f.locator('.hollow').waitFor();
  await f.locator('summary[aria-label="Export"]').click();
  await f.locator('.menu-list button').first().waitFor();
  assert.deepEqual(await f.locator('.menu-list button').allInnerTexts(), ['Report with sources']);
  await f.locator('.menu-list button').first().click();
  await still('.kept');
  assert.ok((await f.locator('.kept').innerText()).length > 20, 'the kept quote was read afresh');
  await f.locator('.apart button:has-text("Copy")').click();
  await f.locator('#toast:has-text("Copied")').waitFor();
  await done();
});

test('it works in the strictest frame: no workers, no form submission', async () => {
  const { f, settled, titles, done } = await open({ tight: true }, { expect: ['worker-src', 'focus-without-user-activation'] });
  await f.locator('#words').click();
  await f.locator('#words').fill('handshake ai');
  await f.locator('#words').press('Enter');
  await settled();
  assert.ok((await titles()).length > 10);
  await f.locator('summary[aria-label="More"]').click();
  await f.locator('.menu-list button:has-text("Rename")').click();
  await f.locator('dialog input').fill('My search');
  await f.locator('dialog button:has-text("Rename")').click();
  await f.locator('dialog').waitFor({ state: 'detached' });
  await f.locator('.overview h1, .brand').first().waitFor();
  await done();
});

test('it fits a phone', async () => {
  const { page, f, still, settled, done } = await open();
  await page.setViewportSize({ width: 360, height: 720 });
  await f.locator('#words').fill('handshake ai');
  await f.locator('#words').press('Enter');
  await settled();
  const wide = () => f.locator('body').evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(await wide() <= 0);
  await f.locator('.switcher a:has-text("Overview")').click();
  await still('.overview');
  assert.ok(await wide() <= 0);
  await done();
});

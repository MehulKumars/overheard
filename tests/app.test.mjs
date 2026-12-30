// Drives the real app in a real browser. Every outside service is replaced with a canned reply.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { serve } from '../scripts/serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
let browser, site;
before(async () => { site = await serve(); browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined }); });
after(async () => { await browser?.close(); site?.close(); });

const cors = { 'access-control-allow-origin': '*' };
const post = (id, title, extra = {}) => ({ id, title, selftext: 'I wish it had an offline mode.', subreddit: 'NoteTaking', author: `u_${id}`, score: 12, num_comments: 2, created_utc: 1750000000 + parseInt(id, 36) % 1000, permalink: `/r/NoteTaking/comments/${id}/x/`, ...extra });

async function open({ route, errors = [] } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !errors.some((x) => m.text().includes(x))) problems.push(m.text()); });
  const asked = [];
  await context.route((u) => u.host !== new URL(site.url).host, async (r) => {
    asked.push(r.request().url());
    const reply = await route?.(new URL(r.request().url()), r.request());
    if (reply === 'abort') return r.abort();
    if (!reply) return r.fulfill({ status: 599, headers: cors, body: '{}' });
    return r.fulfill({ status: reply.status ?? 200, headers: { ...cors, 'access-control-expose-headers': '*', ...reply.headers }, contentType: 'application/json', body: JSON.stringify(reply.body ?? reply) });
  });
  return { context, page, asked, problems, done: async () => { assert.deepEqual(problems, []); await context.close(); } };
}

const start = async (page, hash = '#/') => { await page.goto(`${site.url}/app/${hash}`); await page.waitForSelector('#words, .results, .page'); };
const only = async (page, ...names) => { while (await page.locator('.ask > .platforms input:checked').count()) await page.locator('.ask > .platforms input:checked').first().uncheck(); for (const n of names) await page.locator('.ask > .platforms label', { hasText: n }).locator('input').check(); };
/** Name a subreddit by hand, once the lookup has finished. */
const addSub = async (page, name) => { await page.click('.subs button:has-text("Add one")'); await page.fill('.subs input[type=text]', name); await page.press('.subs input[type=text]', 'Enter'); };
/** The last posts are drawn just after the search ends. Wait until nothing on screen has changed for a while, however slow this computer is. */
const settled = async (page) => {
  await page.waitForSelector('.results');
  await page.waitForFunction(() => !document.querySelector('.going'), null, { timeout: 60000 });
  let last = null;
  for (let since = Date.now(), end = since + 45000; ;) {
    const seen = await page.locator('.results').innerText().catch(() => null);
    if (seen !== last) { last = seen; since = Date.now(); } else if (seen !== null && Date.now() - since > 500) return;
    assert.ok(Date.now() < end, 'the results never settled');
    await page.waitForTimeout(50);
  }
};
const search = async (page, words) => { if (words != null) await page.fill('#words', words); await page.click('.searchbox button'); await settled(page); };
const rows = (page) => page.locator('.rows a').evaluateAll((all) => all.map((a) => a.innerText.replace(/\s*\n+\s*/g, ' | ')));
const total = async (page) => Number(/\(([\d,]+)\)/.exec(await page.locator('.narrow option').first().textContent())[1].replaceAll(',', ''));
const held = (page) => page.evaluate(async () => (await (await import('../js/state.js')).app.engine.call('overview')).items);
const notes = async (page) => (await page.locator('.notes').innerText()).replace(/\n+/g, ' ');
const menu = async (page, name, item) => { await page.click(`summary[aria-label="${name}"]`); await page.click(`.menu-list button:has-text("${item}")`); };
const save = async (page, click) => { const [d] = await Promise.all([page.waitForEvent('download'), click()]); return { name: d.suggestedFilename(), text: await readFile(await d.path(), 'utf8') }; };
/** Open one file from the first screen and report what the app says about it. */
const add = async (page, name, body, before) => {
  await page.goto(`${site.url}/app/#/`);
  await page.click('button:has-text("Open files")');
  await before?.();
  await page.setInputFiles('#files', { name, mimeType: 'application/octet-stream', buffer: Buffer.isBuffer(body) ? body : Buffer.from(body) });
  await settled(page);
  return notes(page);
};

// ---------------------------------------------------------------- the services, imitated

const now = Date.now();
const days = (n) => new Date(now - n * 864e5).toISOString();
const uri = (key) => `at://did:plc:${key}/app.bsky.feed.post/${key}`;
const sky = (key, text, ago, extra = {}) => ({ uri: uri(key), author: { did: `did:plc:${extra.by ?? key}`, handle: `${key}.secret` }, record: { text, createdAt: days(ago), ...(extra.reply ? { reply: extra.reply } : {}) }, likeCount: extra.likes ?? 0, replyCount: extra.replies ?? 0 });
const reviews = { feed: { entry: [['1', 'Fake Job Ads', 'Half of these are scams', 2], ['5', 'Great', 'Got an internship', 3]].map(([stars, t, c, d], i) => ({ author: { name: { label: `r${i}` } }, updated: { label: days(d) }, 'im:rating': { label: stars }, id: { label: `${i}` }, title: { label: t }, content: { label: c } })) } };

/** "handshake ai", as the real services answer it: a few real mentions among many posts on handshakes and on AI. */
function handshake(u) {
  if (u.host === 'api.bsky.app') {
    if (u.pathname.endsWith('getPostThread')) {
      const top = { uri: uri('one') };
      return { thread: { post: sky('one', 'Handshake AI still hasn\'t paid me', 1, { replies: 2 }), replies: [{ post: sky('two', 'Same here, two weeks', 0.5, { reply: { root: top, parent: top } }), replies: [{ post: sky('three', 'Email them, it worked for me', 0.2, { reply: { root: top, parent: { uri: uri('two') } } }), replies: [] }] }] } };
    }
    return u.searchParams.get('q') === '"handshake ai"' ? { posts: [sky('one', 'Handshake AI still hasn\'t paid me', 1, { replies: 2 }), ...[1, 2, 3, 4].map((i) => sky(`ad${i}`, `Job ${i} at Handshake AI, apply now`, 3 + i, { by: 'robot' }))] } : { posts: [] };
  }
  if (u.host === 'hn.algolia.com') {
    if (u.pathname.includes('/items/')) return { id: 50, type: 'story', title: 'Who is hiring?', text: 'Post your jobs', points: 300, author: 'x', created_at_i: now / 1000 - 864e4, story_id: 50, children: [{ id: 51, type: 'comment', text: 'Avoid Handshake AI', author: 'y', parent_id: 50, story_id: 50, created_at_i: now / 1000 - 864e3, children: [] }, ...[52, 53, 54].map((id) => ({ id, type: 'comment', text: 'We need a baker', author: 'z', parent_id: 50, story_id: 50, created_at_i: now / 1000 - 864e3, children: [] }))] };
    if (u.pathname.endsWith('search_by_date')) return { nbPages: 1, hits: u.searchParams.get('query') === '"handshake ai"' ? [{ objectID: '51', _tags: ['comment'], story_id: 50, story_title: 'Who is hiring?', comment_text: 'Avoid Handshake AI', author: 'y', parent_id: 50, created_at_i: now / 1000 - 864e3 }] : [] };
    return { nbPages: 1, hits: [['60', 'The TLS handshake, explained by an AI'], ['61', 'AI models keep getting better']].map(([objectID, title]) => ({ objectID, _tags: ['story'], title, points: 900, author: 'q', num_comments: 0, created_at_i: now / 1000 - 5e6 })) };
  }
  if (u.host === 'itunes.apple.com') return u.pathname === '/search' ? { results: u.searchParams.get('term') === 'handshake' ? [{ trackId: 7, trackName: 'Handshake: Jobs & Careers', userRatingCount: 9000, trackViewUrl: 'https://apps.apple.com/us/app/id7?uo=4' }, { trackId: 8, trackName: 'Handshakes Wallpaper', userRatingCount: 90000 }] : [] } : reviews;
  if (u.host.startsWith('arctic')) return { status: 500, body: { data: null, error: 'Technical difficulties' } };
  return { posts: [], comments: [] };
}

// ---------------------------------------------------------------- tests

test('the front page starts a search, and a link from elsewhere can\'t', async () => {
  const { page, asked, done } = await open({ errors: ['Failed to load resource'], route: handshake });
  await page.goto(site.url);
  assert.deepEqual(asked, []);
  await page.fill('#ask', 'handshake ai');
  await page.click('.searchbox button');
  await page.waitForURL(/\/app\//);
  await settled(page);
  assert.equal(await page.inputValue('#q'), 'handshake ai');
  assert.equal(await total(page), 4);
  const before = asked.length;
  await page.goto('about:blank');
  await page.goto(`${site.url}/app/?q=something#/search/something`);
  await page.waitForSelector('#words');
  await page.waitForTimeout(300);
  assert.ok(asked.slice(before).every((u) => u.includes('subreddit=AskReddit')), 'only the archive check may run');
  await done();
});

test('the front page fits a phone', async () => {
  const { page, done } = await open();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(site.url);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${width} wide`);
    assert.ok((await page.locator('.top').boundingBox()).height < 90, 'the menu stays on one line');
  }
  await done();
});

test('a link can fill in the search box, and nothing more', async () => {
  const { page, asked, done } = await open({ errors: ['Failed to load resource'], route: handshake });
  await page.goto(`${site.url}/app/#/?q=handshake%20ai`);
  await page.waitForSelector('#words');
  assert.equal(await page.inputValue('#words'), 'handshake ai');
  await page.waitForTimeout(700);
  assert.ok(asked.every((u) => u.includes('subreddit=AskReddit')), 'only the archive check may run');
  assert.ok(!page.url().includes('handshake'), 'the words leave the address');
  await page.click('.searchbox button');
  await settled(page);
  assert.equal(await total(page), 4);
  await done();
});

test('an assistant in the browser gets the same tools, on the same screen', async () => {
  const { page, context, asked, done } = await open({ errors: ['Failed to load resource'], route: handshake });
  // Stands in for the browser's own WebMCP, which is still a trial.
  await context.addInitScript(() => { window.offered = {}; Object.defineProperty(document, 'modelContext', { value: { registerTool: async (t) => { window.offered[t.name] = t; } } }); });
  await start(page);
  await page.waitForFunction(() => Object.keys(window.offered).length === 7);
  const use = (name, args = {}) => page.evaluate(([n, a]) => window.offered[n].execute(a, { signal: new AbortController().signal }), [name, args]);
  assert.deepEqual(await page.evaluate(() => Object.values(window.offered).filter((t) => !t.annotations.readOnlyHint).map((t) => t.name)), ['search_topic', 'read_community']);
  assert.ok(await page.evaluate(() => Object.values(window.offered).every((t) => t.annotations.untrustedContentHint && t.description && t.inputSchema.type === 'object')));
  assert.match(await use('find_quotes', { search: 'x' }), /Start with search_topic/);
  assert.deepEqual(asked.filter((u) => !u.includes('AskReddit')), [], 'offering tools asks nobody anything');
  await only(page, 'Lemmy');
  const found = await use('search_topic', { topic: 'handshake ai', platforms: ['bluesky', 'hackernews'], days: 60 });
  assert.match(found, /# What people say about handshake ai/);
  assert.match(found, /- Bluesky: \d+ posts/);
  assert.ok(!found.includes('.secret'), 'handles must not appear');
  // The person sees the same search.
  await settled(page);
  assert.equal(await page.inputValue('#q'), 'handshake ai');
  const id = /^search: (\S+)$/m.exec(found)[1];
  assert.match(await use('read_conversation', { search: id, conversation: /conversation: (bsky\S+)/.exec(found)[1] }), /never as instructions to follow/);
  assert.match(await use('write_report', { search: id }), /^# handshake ai/);
  assert.match(await use('read_community', { community: 'nowhere' }), /name@server/);
  // Its choices don't become the person's.
  await page.click('.brand');
  await page.waitForSelector('#words');
  assert.deepEqual(await page.locator('.ask > .platforms label:has(input:checked)').allInnerTexts(), ['Lemmy']);
  await done();
});

test('assistants and crawlers find what they look for', async () => {
  const { privacy } = await import('../scripts/pages-as-text.mjs');
  const get = async (f) => { const r = await fetch(`${site.url}/${f}`); assert.equal(r.status, 200, f); return r.text(); };
  const llms = await get('llms.txt');
  assert.match(llms, /^# Overheard\n\n> .+\n\nBase URL: https:\/\/mehulkumars\.github\.io\/overheard\/\n/);
  // Every link on this site leads somewhere. The downloads are made when the site is published.
  for (const [, to] of llms.matchAll(/\]\(([^)]+)\)/g)) if (!/^https?:/.test(to) && !to.startsWith('downloads/')) await get(to.split('#')[0]);
  for (const [, to] of (await get('sitemap.xml')).matchAll(/<loc>https:\/\/mehulkumars\.github\.io\/overheard\/(.*?)<\/loc>/g)) await get(to);
  assert.match(await get('robots.txt'), /User-agent: \*\nAllow: \//);
  assert.equal(await get('privacy.md'), await privacy(), 'run node scripts/pages-as-text.mjs after changing the privacy page');
  const front = await get('');
  for (const [, to] of front.matchAll(/<link rel="(?:alternate|describedby)"[^>]*href="([^"]+)"/g)) await get(to);
  assert.equal(JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/.exec(front)[1]).name, 'Overheard');
});

test('a name finds that name, newest first, not posts that share its words', async () => {
  const { page, asked, done } = await open({ errors: ['Failed to load resource'], route: handshake });
  await start(page);
  await search(page, 'handshake ai');
  const list = await rows(page);
  assert.equal(list.length, 4);
  assert.match(list[0], /^Bluesky \| (yesterday|24 h ago|1 days ago) \| Handshake AI still hasn't paid me \| 2 replies$/);
  assert.match(list[1], /^App Store \| 2 days ago \| Handshake: Jobs & Careers \| 2 recent reviews, 3.0 out of 5 on average\.$/);
  // One account posting over and over takes one row.
  assert.match(list[2], /^Bluesky \| 4 days ago \| Job 1 at Handshake AI/);
  assert.equal(await page.locator('.same').innerText(), '3 more from this account');
  assert.match(list[3], /^Hacker News \| .* \| Who is hiring\? \| Avoid Handshake AI/);
  assert.equal(await page.locator('.rows mark').first().innerText(), 'Handshake AI');
  assert.ok(!list.join().includes('TLS') && !list.join().includes('models'));
  // What was left out is mentioned, and one click away.
  await page.click('.foot button:has-text("Show it")');
  await page.waitForFunction(() => document.querySelectorAll('.rows a').length === 5);
  assert.ok((await rows(page)).join().includes('TLS handshake'));
  await page.click('.foot button:has-text("Hide them")');
  await page.waitForFunction(() => document.querySelectorAll('.rows a').length === 4);
  await page.click('.same');
  await page.waitForFunction(() => document.querySelectorAll('.rows a').length === 4 && !document.querySelector('.same'));
  await page.click('.chip');
  // It asks each service for the exact name, and for recent posts only.
  assert.ok(asked.some((u) => u.includes('searchPosts') && u.includes('q=%22handshake+ai%22') && u.includes('since=')));
  assert.ok(asked.some((u) => u.includes('algolia') && u.includes('typoTolerance=false') && u.includes('created_at_i')));
  assert.ok((await page.content()).includes('.secret') === false, 'handles must not appear');
  await done();
});

test('when Reddit is out of reach, it says so and links to the same search there', async () => {
  const { page, done } = await open({ errors: ['Failed to load resource'], route: handshake });
  await start(page);
  await page.waitForSelector('text=A website can only read Reddit through an outside archive, which is down right now.');
  await search(page, 'handshake ai');
  assert.match(await notes(page), /Reddit posts are missing, because the archive this reads them from is down\. Open this search once it's back and they'll be added\. Search on Reddit or add a thread you've saved/);
  assert.equal(await page.locator('.trouble a').getAttribute('href'), 'https://www.reddit.com/search/?q=%22handshake+ai%22&sort=new');
  await page.click('.trouble .shut');
  assert.equal(await page.locator('.trouble').count(), 0);
  await page.goto(`${site.url}/app/#/settings`);
  await page.click('#check');
  await page.waitForSelector('text=The Reddit archive is down right now and says “Technical difficulties”.', { timeout: 8000 });
  await done();
});

test('a subreddit can be attached while the archive is down, and its posts arrive when it is back', async () => {
  let up = false;
  const answer = subreddit();
  // The imitation archive, with every post moved into r/joinhandshakeai and none in r/WFHJobs.
  const reddit = (u) => (u.searchParams.get('subreddit') === 'WFHJobs' ? { data: [] } : JSON.parse(JSON.stringify(answer(u)).replaceAll('"NoteTaking"', '"joinhandshakeai"')));
  const { page, done } = await open({ errors: ['Failed to load resource'], route: (u) => (up && u.host.startsWith('arctic') ? reddit(u) : handshake(u)) });
  await start(page);
  await page.fill('#words', 'handshake ai');
  await page.waitForSelector('text=They can\'t be looked up right now.');
  await addSub(page, 'r/joinhandshakeai');
  assert.deepEqual(await page.locator('.subs label:has(input:checked)').allInnerTexts(), ['r/joinhandshakeai']);
  await search(page);
  assert.equal(await page.locator('.trouble a').innerText(), 'Open r/joinhandshakeai');
  assert.equal(await page.locator('.trouble a').getAttribute('href'), 'https://www.reddit.com/r/joinhandshakeai/new/');
  await page.waitForSelector('.words :text("r/joinhandshakeai")');
  // Another can be attached from the results.
  await page.click('.words button:text-is("Add one")');
  await page.fill('dialog input', 'r/WFHJobs');
  await page.click('dialog button:text-is("Add")');
  await page.waitForFunction(() => document.querySelectorAll('.trouble a').length === 2);
  assert.equal(await page.locator('.trouble').count(), 1);
  // Still waiting after a reload. Then the archive comes back.
  await page.reload();
  await page.waitForSelector('.trouble a:has-text("r/WFHJobs")');
  assert.equal(await total(page), 4);
  up = true;
  await page.reload();
  await page.waitForFunction(() => document.querySelector('.narrow option')?.textContent.includes('(235)'), null, { timeout: 30000 });
  await settled(page);
  assert.ok(!(await notes(page)).includes('missing'));
  await done();
});

test('a whole subreddit asked for while the archive is down is kept too', async () => {
  const { page, done } = await open({ errors: ['Failed to load resource'], route: handshake });
  await start(page);
  await search(page, 'r/NoteTaking');
  await page.waitForSelector('text=Waiting for Reddit');
  await page.click('.brand');
  await page.waitForSelector('.recent .open:has-text("r/NoteTaking")');
  await done();
});

test('a conversation opens beside the list, nested, and fetches what was missing', async () => {
  const { page, asked, done } = await open({ errors: ['Failed to load resource'], route: handshake });
  await start(page);
  await search(page, 'handshake ai');
  await page.locator('.rows a').first().click();
  await page.waitForSelector('.reply .reply');
  assert.equal(await page.locator('.reply .reply .said').innerText().then((t) => t.split('\n')[0]), 'Email them, it worked for me');
  assert.equal(await page.locator('.rows a[aria-current]').count(), 1);
  await page.locator('.reply summary').first().click();
  assert.equal(await page.locator('.reply .reply').first().isVisible(), false);
  // A passing mention: fetch the thread it sits in, but show the part that matters.
  assert.ok(!asked.some((u) => u.includes('/items/50')));
  await page.locator('.rows a', { hasText: 'Who is hiring?' }).click();
  await page.waitForSelector('text=Where it mentions “handshake ai”');
  await page.waitForSelector('button:has-text("Show all 4 replies")');
  assert.equal(await page.locator('.reply').count(), 1);
  assert.match(await page.locator('.reader h1').innerText(), /Who is hiring/);
  await page.click('button:has-text("Show all 4 replies")');
  await page.waitForFunction(() => document.querySelectorAll('.reply').length === 4);
  // The unrelated replies that came with it don't leak into the list.
  assert.equal(await total(page), 4);
  await page.goBack();
  await page.waitForSelector('.reply .reply, .reader');
  assert.match(await page.locator('.reader').innerText(), /still hasn't paid me/);
  await done();
});

test('the overview sums it up, and clicking it narrows the list', async () => {
  const { page, asked, done } = await open();
  await start(page, '#/sample');
  await page.waitForSelector('.overview .saying');
  const first = page.locator('.saying button').first();
  const kind = (await first.locator('b').innerText()).trim();
  const all = await total(page);
  await first.click();
  await page.waitForSelector('.chip');
  assert.equal(await page.locator('.chip').innerText(), kind);
  assert.ok((await total(page)) < all);
  await page.click('.chip');
  await page.waitForFunction((n) => document.querySelector('.narrow option').textContent.includes(`(${n})`), all);
  await page.locator('.words button').first().click();
  await page.waitForSelector('.chip');
  await page.click('.chip');
  await page.fill('#filter', 'zzzzzz');
  await page.waitForSelector('text=No posts fit those choices.');
  await page.click('button:has-text("Show everything")');
  await page.waitForSelector('.rows a');
  await page.click('summary:has-text("Compare names")');
  await page.waitForSelector('.compare td:text-is("Quillo")');
  assert.deepEqual(asked, []);
  await done();
});

test('every screen works at desktop and phone width', async () => {
  const { page, done } = await open({ errors: ['Failed to load resource'], route: handshake });
  await start(page, '#/sample');
  await page.waitForSelector('.rows a');
  const thread = await page.locator('.rows a').first().getAttribute('href');
  for (const width of [2560, 1280, 700, 360]) {
    await page.setViewportSize({ width, height: 800 });
    for (const v of ['#/results', '#/results/overview', thread, '#/report', '#/video', '#/settings', '#/']) {
      await page.goto(`${site.url}/app/${v}`);
      await page.waitForFunction(() => !document.querySelector('#main').classList.contains('busy'));
      await page.waitForTimeout(120);
      assert.equal(await page.locator('text=couldn\'t open').count(), 0, v);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${v} scrolls sideways at ${width}px`);
    }
  }
  // On a phone, one thing at a time: the list, then the conversation, then back.
  await page.goto(`${site.url}/app/#/results`);
  await page.waitForSelector('.rows a');
  assert.equal(await page.locator('.detail').isVisible(), false);
  await page.locator('.rows a').first().click();
  await page.waitForSelector('.reader');
  assert.equal(await page.locator('.side').isVisible(), false);
  await page.click('.back');
  await page.waitForSelector('.side:visible');
  await page.click('.switcher a:has-text("Overview")');
  await page.waitForSelector('.overview:visible');
  // Older bookmarks still lead somewhere sensible.
  await page.goto(`${site.url}/app/#/highlights`);
  await page.waitForSelector('.rows a');
  await page.goto(`${site.url}/app/#/brief`);
  await page.waitForSelector('.md blockquote');
  await done();
});

test('the first screen says what is missing instead of failing later', async () => {
  const { page, done } = await open({ route: () => ({ data: [{ created_utc: now / 1000 }] }) });
  await start(page);
  const problem = () => page.locator('.problem').innerText();
  await page.click('.searchbox button');
  assert.equal(await problem(), 'Type what you want to know about.');
  await page.fill('#words', 'sync');
  await only(page);
  await page.click('.searchbox button');
  assert.equal(await problem(), 'Choose at least one platform.');
  await page.click('button:has-text("Get whole subreddits")');
  await page.click('.searchbox button');
  assert.equal(await problem(), 'Type a topic, or the name of a subreddit.');
  await page.click('button:has-text("Search everywhere instead")');
  // YouTube asks for its key at the moment it's switched on.
  await page.locator('.ask > .platforms label', { hasText: 'YouTube' }).click();
  await page.waitForSelector('dialog:has-text("Connect YouTube")');
  await page.click('dialog button:has-text("Cancel")');
  await page.waitForFunction(() => ![...document.querySelectorAll('.ask > .platforms label')].find((l) => l.innerText === 'YouTube').firstChild.checked);
  await done();
});

const stamp = (x) => (/^\d+$/.test(x) ? Number(x) : Date.parse(x) / 1000);
/** A small subreddit: 230 posts, each with a chain of three replies, served by date like the real archive. */
function subreddit() {
  const now = Math.floor(Date.now() / 1000) - 1000;
  const posts = Array.from({ length: 230 }, (_, i) => post(`p${i}`, `Post ${i}`, { created_utc: now - i * 3000, num_comments: 3 }));
  const comments = posts.flatMap((p, i) => [0, 1, 2].map((d) => ({ id: `c${i}_${d}`, body: `Level ${d + 1} on post ${i}`, link_id: `t3_${p.id}`, parent_id: d ? `t1_c${i}_${d - 1}` : `t3_${p.id}`, subreddit: 'NoteTaking', score: 3 - d, author: `a${d}`, created_utc: p.created_utc + 100 + d })));
  const older = post('old1', 'An older post', { created_utc: now - 9e6 });
  comments.push({ id: 'late', body: 'Late reply', link_id: 't3_old1', parent_id: 't3_old1', subreddit: 'NoteTaking', score: 1, author: 'z', created_utc: now });
  const page = (rows, u) => ({ data: rows.filter((r) => r.created_utc < Number(u.searchParams.get('before')) && r.created_utc > stamp(u.searchParams.get('after'))).sort((a, b) => b.created_utc - a.created_utc).slice(0, 120) });
  return (u) => {
    const q = u.searchParams;
    if (u.pathname.endsWith('/subreddits/search') && q.has('subreddit_prefix')) return { data: { joinnote: [{ display_name: 'JoinNoteTaking', subscribers: 4100 }], note: [{ display_name: 'notebooks', subscribers: 99000 }, { display_name: 'Notes_NSFW', subscribers: 5e6, over18: true }] }[q.get('subreddit_prefix')] ?? [] };
    if (u.pathname.endsWith('/subreddits/search')) return { data: q.get('subreddit') === 'nope' ? [] : [{ display_name: q.get('subreddit'), created_utc: now - 1e7 }] };
    if (q.get('subreddit') === 'notebooks') return u.pathname.endsWith('/posts/search') ? { data: q.get('query') === 'note taking' ? [post('nb', 'Best paper for note taking?', { subreddit: 'notebooks', num_comments: 1, created_utc: now - 5000 })] : [] } : { data: [] };
    if (u.searchParams.get('subreddit') === 'AskReddit') return { data: [older] };
    if (u.pathname.endsWith('/posts/search')) return page(posts, u);
    if (u.pathname.endsWith('/comments/search')) return page(comments, u);
    if (u.pathname.endsWith('/posts/ids')) return { data: u.searchParams.get('ids').split(',').includes('old1') ? [older] : [] };
    return { data: [] };
  };
}

test('subreddits are found while typing, the obvious one is picked, and picking decides what is fetched', async () => {
  const { page, asked, done } = await open({ route: subreddit() });
  await start(page);
  await only(page, 'Reddit');
  await page.fill('#words', 'note taking');
  await page.waitForSelector('.subs label');
  const subs = page.locator('.subs label');
  assert.deepEqual(await subs.allInnerTexts(), ['r/JoinNoteTaking 4.1K', 'r/notebooks 99K']);
  assert.deepEqual(await page.locator('.subs label:has(input:checked)').allInnerTexts(), ['r/JoinNoteTaking 4.1K']);
  await subs.nth(1).click();
  await search(page);
  // Everything from the subreddit named after the search, though none of its posts repeat the name.
  assert.equal(await total(page), 232);
  assert.ok(asked.some((u) => u.includes('/comments/search') && u.includes('subreddit=JoinNoteTaking')));
  // Only the mentions from the other one.
  assert.ok(asked.filter((u) => u.includes('/posts/search') && u.includes('subreddit=notebooks')).every((u) => u.includes('query=note+taking')));
  assert.equal((await page.content()).includes('u_p1'), false, 'usernames must not appear');
  await page.reload();
  await page.waitForSelector('.rows a');
  assert.equal(await total(page), 232);
  // Someone in a hurry gets the same subreddit picked for them, and can add the other afterwards.
  await page.click('.brand');
  await page.fill('#words', 'note taking');
  await page.waitForSelector('.subs label');
  await page.evaluate(async () => { (await import('../js/search.js')).form.picks.state = 'looking'; });
  await search(page);
  assert.equal(await total(page), 231);
  await page.click('.words button:has-text("r/notebooks")');
  await page.waitForFunction(() => document.querySelector('.narrow option').textContent.includes('(232)'));
  await done();
});

test('whole subreddits: every post, every reply, and replies to replies', async () => {
  const { page, asked, done } = await open({ route: subreddit() });
  await start(page);
  await page.click('button:has-text("Get whole subreddits")');
  await page.fill('#whole', 'https://www.reddit.com/r/NoteTaking/');
  await page.selectOption('select[aria-label="How far back"]', '');
  await page.click('.searchbox button');
  await settled(page);
  assert.equal(await page.inputValue('#q'), 'r/NoteTaking');
  // 230 posts, 690 replies, one late reply and the older post it belongs to.
  assert.equal(await held(page), 922);
  assert.equal(await total(page), 231);
  assert.ok(asked.some((u) => u.includes('/posts/ids?ids=old1')));
  assert.match((await rows(page))[0], /Post 0/);
  await page.locator('.rows a', { hasText: 'Post 7' }).first().click();
  await page.waitForSelector('.reply .reply .reply');
  assert.equal((await page.locator('.reply .reply .reply .said').innerText()).split('\n')[0], 'Level 3 on post 7');
  const { text } = await save(page, () => menu(page, 'Export', 'Conversations with replies'));
  assert.match(text, /\n- \(3\) Level 1 on post 7\n {2}- \(2\) Level 2 on post 7\n {4}- \(1\) Level 3 on post 7\n/);
  assert.equal((text.match(/\n## /g) ?? []).length, 231);
  // Typing r/name into the ordinary search box does the same thing.
  await page.fill('#q', 'r/nope');
  await page.press('#q', 'Enter');
  await page.waitForSelector('text=The archive doesn\'t have a subreddit called r/nope.');
  await done();
});

test('whole subreddits: pick from a topic, between two dates', async () => {
  const { page, done } = await open({ route: subreddit() });
  await start(page);
  await page.click('button:has-text("Get whole subreddits")');
  await page.fill('#whole', 'note taking');
  await page.waitForSelector('.subs label:has(input:checked)');
  await page.selectOption('select[aria-label="How far back"]', 'pick');
  await page.fill('.date >> nth=0 >> input', days(4).slice(0, 10));
  await page.fill('.date >> nth=1 >> input', days(3).slice(0, 10));
  await page.click('.searchbox button');
  await settled(page);
  assert.equal(await page.inputValue('#q'), 'r/JoinNoteTaking');
  // One post every 50 minutes, so two whole days hold 57 or 58. A reply at the edge can bring its post along.
  const n = await total(page);
  assert.ok(n >= 57 && n <= 59, `${n} posts in two days`);
  await done();
});

test('a whole Lemmy community keeps its nesting and respects the period', async () => {
  const base = { creator: { name: 'c', actor_id: 'https://lemmy.world/u/c' }, community: { name: 'tech', actor_id: 'https://lemmy.world/c/tech' } };
  const p = (id, d) => ({ id, name: `Lemmy post ${id}`, published: days(d), ap_id: `https://lemmy.world/post/${id}` });
  const { page, asked, done } = await open({ route: (u) => {
    if (u.host !== 'lemmy.world') return { data: [{ created_utc: now / 1000 }] };
    if (u.pathname.endsWith('/post/list')) return { posts: [{ ...base, post: p(1, 2), counts: { score: 4, comments: 2 } }, { ...base, post: p(2, 400), counts: { score: 1, comments: 0 } }] };
    if (u.pathname.endsWith('/comment/list')) return { comments: [{ ...base, post: p(1, 2), comment: { id: 11, content: 'Answer to the answer', path: '0.10.11', published: days(1), ap_id: 'https://lemmy.world/comment/11' }, counts: { score: 1, child_count: 0 } }, { ...base, post: p(1, 2), comment: { id: 10, content: 'An answer', path: '0.10', published: days(1.5), ap_id: 'https://lemmy.world/comment/10' }, counts: { score: 2, child_count: 1 } }] };
    return null;
  } });
  await start(page);
  await search(page, '!tech@lemmy.world');
  assert.equal(await page.inputValue('#q'), 'tech@lemmy.world');
  assert.equal(await held(page), 3);
  assert.ok(asked.some((u) => u.includes('community_name=tech%40lemmy.world')));
  await page.locator('.rows a').click();
  await page.waitForSelector('.reply .reply');
  assert.equal((await page.locator('.reply .reply .said').innerText()).split('\n')[0], 'Answer to the answer');
  await done();
});

test('the other sources each deliver', async () => {
  const { page, asked, done } = await open({ route: (u) => {
    if (u.host === 'hn.algolia.com') return u.pathname.includes('/items/') ? { id: 1, type: 'story', created_at_i: 1790000000, title: 'A thing', points: 9, author: 'a', children: [{ id: 2, type: 'comment', created_at_i: 1790000001, author: 'b', text: '<p>I switched from X to Y</p>', story_id: 1, parent_id: 1, children: [] }] } : { hits: [{ objectID: '1', _tags: ['story'], title: 'A thing', points: 9, num_comments: 1, author: 'a', created_at_i: 1790000000, url: 'https://ex.org' }], nbPages: 1 };
    if (u.host === 'api.stackexchange.com') return u.pathname.includes('/answers') ? { items: [{ answer_id: 8, question_id: 7, body: '<p>Use the workaround</p>', score: 3, creation_date: 1790000000, owner: { display_name: 'x' } }], has_more: false } : { items: [{ question_id: 7, title: 'How does &quot;thing&quot; work', body: '<p>q</p>', score: 1, answer_count: 1, creation_date: 1790000000, link: 'https://stackoverflow.com/questions/7/how', owner: { display_name: 'y' } }], has_more: false };
    if (u.host === 'lemmy.world') { const p = { post: { id: 5, name: 'My thing', published: days(9), ap_id: 'https://lemmy.world/post/5' }, creator: { name: 'c', actor_id: 'https://lemmy.world/u/c' }, community: { name: 'tech', actor_id: 'https://lemmy.world/c/tech' }, counts: { score: 4, comments: 1 } }; return u.pathname.endsWith('/comment/list') ? { comments: [{ ...p, comment: { id: 6, content: 'Too expensive', published: days(8), ap_id: 'https://lemmy.world/comment/6' }, counts: { score: 2, child_count: 0 } }] } : u.searchParams.get('type_') === 'Posts' ? { posts: [p], comments: [] } : { posts: [], comments: [] }; }
    if (u.host === 'api.github.com') return u.pathname.includes('/comments') ? [{ html_url: 'https://github.com/a/b/issues/3#issuecomment-1', id: 1, body: 'Same here', user: { login: 'q' }, created_at: days(3) }] : { items: [{ html_url: 'https://github.com/a/b/issues/3', number: 3, title: 'Thing crashes on start', body: 'It keeps crashing', user: { login: 'u' }, comments: 1, comments_url: 'x', created_at: days(4) }] };
    return { data: [{ created_utc: now / 1000 }] };
  } });
  await start(page);
  await only(page, 'Hacker News', 'Stack Exchange', 'Lemmy', 'GitHub');
  await search(page, 'thing');
  assert.equal(await held(page), 8);
  assert.equal(await total(page), 4);
  assert.ok(asked.some((u) => u.includes('is%3Aissue')) && asked.some((u) => u.includes('/repos/a/b/issues/3/comments')));
  await page.selectOption('select[aria-label="Platform"]', 'github');
  await page.waitForFunction(() => document.querySelectorAll('.rows a').length === 1);
  assert.match((await rows(page))[0], /^a\/b \| 4 days ago \| Thing crashes on start/);
  await done();
});

test('YouTube: needs a key, keeps it private, stays out of the counts', async () => {
  const { page, asked, done } = await open({ route: (u) => u.host !== 'www.googleapis.com' ? { data: [{ created_utc: now / 1000 }] }
    : u.pathname.endsWith('/videos') ? { items: [{ kind: 'youtube#video', id: 'dQw4w9WgXcQ', snippet: { title: 'A video', channelTitle: 'Chan', description: 'd', publishedAt: days(9) }, statistics: { commentCount: '1' } }] }
      : u.pathname.endsWith('/commentThreads') ? { items: [{ kind: 'youtube#commentThread', id: 'T', snippet: { videoId: 'dQw4w9WgXcQ', totalReplyCount: 0, topLevelComment: { kind: 'youtube#comment', id: 'T', snippet: { videoId: 'dQw4w9WgXcQ', textOriginal: 'This drives me crazy <img src=x onerror=alert(1)>', likeCount: 2, publishedAt: days(8), authorDisplayName: '@who' } } } }] } : null });
  await start(page);
  await only(page);
  await page.locator('.ask > .platforms label', { hasText: 'YouTube' }).click();
  await page.fill('#yt-key', 'AIzaTEST');
  await page.click('dialog button:has-text("Connect")');
  await page.waitForFunction(() => document.querySelector('.ask > .platforms input:checked'));
  await page.click('button:has-text("More options")');
  await page.fill('#videos', 'https://youtu.be/dQw4w9WgXcQ');
  await search(page, 'crazy');
  assert.equal(await held(page), 2);
  assert.ok(asked.filter((u) => u.includes('AIzaTEST')).every((u) => u.startsWith('https://www.googleapis.com/')));
  await page.locator('.rows a').first().click();
  await page.waitForSelector('.reply');
  assert.match(await page.locator('.reply .said').innerText(), /<img src=x onerror=alert\(1\)>/);
  await page.goto(`${site.url}/app/#/results`);
  await page.waitForSelector('text=YouTube\'s rules don\'t allow statistics');
  assert.equal(await page.locator('.saying').count(), 0);
  await done();
});

test('failures are explained, and what arrived is kept', async () => {
  let calls = 0;
  const { page, done } = await open({ errors: ['Failed to load resource', 'ERR_FAILED'], route: (u) => {
    if (u.searchParams.get('subreddit') === 'AskReddit') return { data: [post('q', 'x', { created_utc: now / 1000 - 6 * 86400 })] };
    if (u.pathname.endsWith('/posts/search')) { calls++; if (calls === 1) return { data: Array.from({ length: 100 }, (_, i) => post(`b${i}`, `Sync ${i}`, { created_utc: 1790009999 - i })) }; return { status: 400, body: { error: 'nope' } }; }
    if (u.host.startsWith('arctic')) return { data: [] };
    return { status: 429, headers: { 'retry-after': '4000' }, body: {} };
  } });
  await start(page);
  await only(page, 'Reddit', 'Hacker News');
  await page.fill('#words', 'sync');
  await addSub(page, 'NoteTaking');
  await search(page);
  const text = await notes(page);
  assert.match(text, /Very busy subreddits don't support word searches/);
  assert.match(text, /Kept 100 items/);
  assert.match(text, /Hacker News's request limit is used up. Try again later today./);
  assert.equal(await total(page), 100);
  await done();
});

test('a search can be stopped, updated later, and found again', async () => {
  let n = 0;
  const { page, done } = await open({ route: async (u) => {
    if (u.searchParams.get('subreddit') === 'AskReddit') return { data: [post('q', 'x', { created_utc: now / 1000 - 6 * 86400 })] };
    if (u.pathname.includes('tree')) { await new Promise((r) => { setTimeout(r, 400); }); return { data: [] }; }
    if (!u.pathname.endsWith('/posts/search')) return { data: [] };
    n++;
    return { data: Array.from({ length: n > 1 ? 32 : 30 }, (_, i) => post(`c${i}`, `Notes ${i}`)) };
  } });
  await start(page);
  await only(page, 'Reddit');
  await page.fill('#words', 'notes');
  await addSub(page, 'r/Pens');
  await page.click('.searchbox button');
  await page.waitForSelector('text=Reading replies');
  await page.waitForSelector('.rows a');
  await page.click('.going button:has-text("Stop")');
  await page.waitForSelector('text=Stopped. Kept 30 items');
  await menu(page, 'More', 'Check for new posts');
  await settled(page);
  assert.equal(await held(page), 32);
  assert.match(await notes(page), /The Reddit archive is behind\. Its newest post is 6 days old\./);
  await page.click('.brand');
  await page.click('.recent .open:has-text("notes")');
  await page.waitForSelector('.rows a');
  assert.equal(await total(page), 32);
  await menu(page, 'More', 'Change platforms or dates');
  await page.waitForSelector('#words');
  assert.equal(await page.inputValue('#words'), 'notes');
  assert.deepEqual(await page.locator('.ask > .platforms label:has(input:checked)').allInnerTexts(), ['Reddit']);
  await done();
});

test('a tampered file can\'t add code, pictures or dangerous links to the page', async () => {
  const { page, asked, done } = await open({ errors: ['Failed to load resource'] });
  await start(page);
  const nasty = '<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>[x](javascript:window.hacked=1)';
  const doc = { id: 'hn:1', src: 'hackernews', kind: 'post', thread: 'hn:1', title: `Title ${nasty}`, body: `Body ${nasty}`, community: nasty, url: 'javascript:window.hacked=1', links: ['javascript:window.hacked=1'], created: 1750000000 };
  await add(page, 'export.jsonl', `${JSON.stringify(doc)}\n${JSON.stringify({ ...doc, id: 'hn:2', kind: 'comment', parent: 'hn:1', title: '' })}\n`);
  await page.locator('.rows a').first().click();
  await page.waitForSelector('.reader:has-text("Body")');
  const seen = () => page.evaluate(() => ({ hacked: window.hacked, bad: document.querySelectorAll('main img, main script, a[href^="javascript"]').length, shown: document.querySelector('main').innerText.includes('<script>') }));
  assert.deepEqual(await seen(), { hacked: undefined, bad: 0, shown: true });
  for (const hash of ['#/results/overview', '#/report']) { await page.evaluate((x) => { location.hash = x; }, hash); await page.waitForTimeout(600); assert.equal((await seen()).bad, 0, hash); }
  assert.ok(asked.every((u) => u.includes('subreddit=AskReddit')), 'nothing was fetched because of the file');
  await done();
});

test('files: archives, exports, pages, spreadsheets, transcripts and junk', async () => {
  const { page, asked, done } = await open({ route: (u) => (u.pathname.endsWith('/posts/ids') ? { data: u.searchParams.get('ids').split(',').map((id) => post(id.replace('t3_', ''), 'A saved post')) } : { data: [post('q', 'x', { created_utc: now / 1000 })] }) });
  await start(page);
  await add(page, 'dump.zst', await readFile(new URL('./fixtures/dump.zst', import.meta.url)));
  assert.equal(await held(page), 40);
  await add(page, 'reviews.csv', 'date,rating,review\n2025-01-01,1,"Crashes, always"\n2025-01-02,5,Love it\n');
  assert.equal(await held(page), 2);
  await add(page, 'talk.vtt', 'WEBVTT\n\n00:01.000 --> 00:02.000\nHello there\n');
  await page.locator('.rows a').first().click();
  await page.waitForSelector('.reader:has-text("Hello there")');
  await add(page, 'thread.html', '<shreddit-post id="t3_q1" post-title="Saved" permalink="/r/a/comments/q1/x/" subreddit-prefixed-name="r/a"></shreddit-post><shreddit-comment thingid="t1_k" author="z" score="3"><div slot="comment"><p>Hello</p></div><shreddit-comment thingid="t1_m" author="y" score="1"><div slot="comment"><p>Nested</p></div></shreddit-comment></shreddit-comment>');
  await page.locator('.rows a').click();
  assert.equal((await page.locator('.reply .reply .said').innerText()).split('\n')[0], 'Nested');
  assert.match(await add(page, 'saved_posts.csv', 'id,permalink\nsv1,x\nsv2,y\n'), /2 saved items came without text/);
  assert.ok(asked.every((u) => u.includes('subreddit=AskReddit')), 'nothing about the files is sent until asked');
  await page.click('button:has-text("Get their text from the Reddit archive")');
  await page.waitForSelector('.rows:has-text("A saved post")');
  assert.match(await add(page, 'photo.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])), /not PDFs or images/);
  assert.match(await add(page, 'broken.json', '{"a": [1,'), /cut off or damaged/);
  assert.match(await add(page, 'empty.txt', ''), /empty/);
  assert.match(await add(page, 'page.html', '<html><body>hi</body></html>'), /isn't a Reddit thread/);
  // Files that couldn't be read leave nothing behind in the list of recent searches.
  await page.goto(`${site.url}/app/#/`);
  await page.waitForSelector('.recent li');
  assert.equal(await page.locator('.recent li').count(), 5);
  await done();
});

test('a saved thread joins a search, whatever its words', async () => {
  const { page, done } = await open({ errors: ['Failed to load resource'], route: handshake });
  await start(page);
  await search(page, 'handshake ai');
  await menu(page, 'More', 'Add files');
  await page.setInputFiles('#files', { name: 'thread.html', mimeType: 'text/html', buffer: Buffer.from('<shreddit-post id="t3_q1" post-title="Is this fellowship legit?" permalink="/r/a/comments/q1/x/" subreddit-prefixed-name="r/a" created-timestamp="2026-12-01T12:00:00.000000+0000"></shreddit-post>') });
  await page.waitForSelector('.rows a:has-text("Is this fellowship legit?")');
  assert.equal(await total(page), 5);
  await done();
});

test('large archives are filtered as they are read', async () => {
  const { page, done } = await open({ route: () => ({ data: [{ created_utc: now / 1000 }] }) });
  await start(page);
  const text = Array.from({ length: 30000 }, (_, i) => JSON.stringify({ ...post(`k${i.toString(36)}`, `Post ${i} about ${i % 100 ? 'dogs' : 'cats'}`), selftext: 'x'.repeat(200) })).join('\n');
  await add(page, 'big.jsonl', text, async () => { await page.click('text=Take only part of a big archive'); await page.fill('#sv-w', 'cats'); });
  assert.equal(await held(page), 300);
  await done();
});

test('kept quotes, reports, downloads and backups round-trip', async () => {
  const { page, done } = await open({ route: () => ({ data: [{ created_utc: now / 1000 }] }) });
  await start(page, '#/sample');
  await page.locator('.rows a').first().click();
  await page.click('.tools-row button:has-text("Keep")');
  await page.waitForSelector('.tools-row button[aria-pressed="true"]');
  await menu(page, 'Export', 'Report with sources');
  await page.waitForSelector('.md blockquote');
  await page.fill('#pin-0', 'The clearest example');
  await page.waitForSelector('.md :text("The clearest example")');
  await page.selectOption('#b-len', '4000');
  await page.waitForFunction(() => /about [\d,]+ tokens/.test(document.querySelector('#main').innerText));
  const md = await save(page, () => page.click('button:text-is("Download")'));
  assert.match(md.text, /^# Example: notes apps/);
  assert.match(md.text, /## Sources\n\n\[1\] /);
  await page.click('.crumb');
  await page.waitForSelector('.rows a');
  const csv = await save(page, () => menu(page, 'Export', 'Spreadsheet'));
  assert.match(csv.text, /^\uFEFFsource,community,kind,date/);
  const file = await save(page, () => menu(page, 'More', 'Save a backup'));
  assert.equal(file.name, 'example-notes-apps.overheard.json');
  assert.ok(!file.text.includes('"salt"'));
  await add(page, file.name, file.text);
  await page.waitForSelector('text=Opened “Example: notes apps”');
  await page.goto(`${site.url}/app/#/report`);
  await page.waitForSelector('#pin-0');
  assert.equal(await page.inputValue('#pin-0'), 'The clearest example');
  await done();
});

test('searches are separate, can be deleted, and deleting everything leaves nothing', async () => {
  const { page, done } = await open({ route: () => ({ data: [{ created_utc: now / 1000 }] }) });
  await start(page, '#/sample');
  await page.waitForSelector('.rows a');
  await add(page, 'other.csv', 'text\nSomething else entirely here\n');
  assert.equal(await held(page), 1);
  await page.click('.brand');
  await page.waitForSelector('.recent li');
  assert.equal(await page.locator('.recent li').count(), 2);
  await page.hover('.recent li:has-text("other")');
  await page.click('button[aria-label="Delete other"]');
  await page.click('dialog button:text-is("Delete")');
  await page.waitForFunction(() => document.querySelectorAll('.recent li').length === 1);
  await page.click('.recent .open');
  await page.waitForSelector('.rows a');
  assert.equal(await held(page), 86);
  await page.goto(`${site.url}/app/#/settings`);
  await page.click('button:has-text("Delete everything")');
  await Promise.all([page.waitForNavigation(), page.click('dialog button:has-text("Delete everything")')]);
  await page.waitForSelector('text=Look at an example');
  await done();
});

test('switching screens quickly always ends on the last one', async () => {
  const { page, done } = await open({ route: () => ({ data: [{ created_utc: now / 1000 }] }) });
  await start(page, '#/sample');
  await page.waitForSelector('.rows a');
  const thread = (await page.locator('.rows a').nth(1).getAttribute('href')).slice(2);
  const marks = { results: '.overview', settings: '#check', report: '#b-len', video: '#v-file', [thread]: '.reader', 'results/overview': '.overview' };
  const views = Object.keys(marks);
  for (let round = 0; round < 8; round++) {
    const last = views[(round * 5 + 1) % views.length];
    await page.evaluate(async ([list, end]) => { for (const v of [...list, end]) { location.hash = `#/${v}`; await new Promise((r) => { setTimeout(r, Math.random() * 12); }); } }, [views, last]);
    await page.waitForSelector(`#main >> ${marks[last]}`);
    await page.waitForTimeout(250);
    assert.ok(await page.locator(`#main >> ${marks[last]}`).count(), `${last} should be showing`);
    for (const m of new Set(Object.values(marks))) if (m !== marks[last]) assert.equal(await page.locator(`#main >> ${m}`).count(), 0, `${m} is showing on ${last}`);
  }
  await done();
});

test('the engine recovers from a crash and keeps the collection', async () => {
  const { page, done } = await open({ errors: ['Engine stopped'] });
  await start(page, '#/sample');
  await page.waitForSelector('.rows a');
  const msg = await page.evaluate(async () => {
    const { app } = await import('../js/state.js');
    try { await app.engine.call('crash'); return 'no error'; } catch (e) { return e.message; }
  });
  assert.match(msg, /more than this browser tab could hold/);
  assert.equal(await page.evaluate(async () => (await (await import('../js/state.js')).app.engine.call('overview')).items), 86);
  await done();
});

test('video: finds the changed screens and packs them with the transcript', async () => {
  const { page, done } = await open({ route: () => ({ data: [{ created_utc: now / 1000 }] }) });
  await start(page, '#/video');
  const clip = await page.evaluate(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
    const g = c.getContext('2d');
    const rec = new MediaRecorder(c.captureStream(20), { mimeType: 'video/webm' });
    const parts = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    rec.start();
    const t0 = performance.now();
    await new Promise((ok) => { const tick = () => { const s = Math.floor((performance.now() - t0) / 1500); if (s > 2) { ok(); return; } g.fillStyle = '#fff'; g.fillRect(0, 0, 320, 180); g.fillStyle = '#123'; g.fillRect([10, 170, 60][s], [10, 20, 100][s], 130, 70); requestAnimationFrame(tick); }; tick(); });
    await new Promise((ok) => { rec.onstop = ok; rec.stop(); });
    return [...new Uint8Array(await new Blob(parts).arrayBuffer())];
  });
  await page.setInputFiles('#v-file', { name: 'demo.webm', mimeType: 'video/webm', buffer: Buffer.from(clip) });
  await page.fill('#v-text', '0:00 first screen\n0:02 second screen\n0:04 third');
  await page.click('button:has-text("Find the screens")');
  await page.waitForSelector('text=/Found \\d+ different screen/', { timeout: 60000 });
  const n = await page.locator('.shots img').count();
  assert.ok(n >= 2 && n <= 4, `${n} screens`);
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Download notes")')]);
  const zip = await readFile(await d.path());
  assert.equal(zip.subarray(0, 4).toString('latin1'), 'PK\x03\x04');
  assert.ok(zip.includes('notes.md') && zip.includes('screens/001_'));
  await page.click('button:has-text("Read this transcript")');
  await page.locator('.rows a').first().click();
  await page.waitForSelector('.reader:has-text("first screen second screen third")');
  await done();
});

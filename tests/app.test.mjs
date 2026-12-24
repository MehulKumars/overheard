// Drives the real app in a real browser. Every outside service is replaced with a canned reply.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { serve } from '../scripts/serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
let browser, site;
before(async () => { site = await serve(); browser = await chromium.launch(); });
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

const start = async (page, hash = '#/') => { await page.goto(`${site.url}/app/${hash}`); await page.waitForSelector('#main h1, #main h2, .quote, #words'); };
const only = async (page, ...names) => { while (await page.locator('.chip input:checked').count()) await page.locator('.chip input:checked').first().uncheck(); for (const n of names) await page.locator('.chip', { hasText: n }).locator('input').check(); };
const settled = async (page) => { await page.waitForSelector('#head:not([hidden])'); await page.waitForFunction(() => !document.querySelector('.job.running'), null, { timeout: 30000 }); await page.waitForTimeout(150); };
const headText = async (page) => (await page.locator('#head').innerText()).replace(/\n+/g, '\n');
const search = async (page) => { await page.click('.searchbox button'); await settled(page); };
/** Open one file from the first screen and report what the app says about it. */
const add = async (page, name, body, before) => {
  await page.goto(`${site.url}/app/#/`);
  await page.click('button:has-text("Open files")');
  await before?.();
  await page.setInputFiles('#files', { name, mimeType: 'application/octet-stream', buffer: Buffer.isBuffer(body) ? body : Buffer.from(body) });
  await settled(page);
  return headText(page);
};

test('the front page marks text as you type, without contacting anyone', async () => {
  const { page, asked, done } = await open();
  await page.goto(site.url);
  await page.fill('.live textarea', 'Is there a way to stop it? It keeps crashing.');
  await page.waitForSelector('.live mark.complaint');
  assert.equal(await page.locator('.live mark.request').innerText(), 'Is there a way');
  assert.equal(await page.locator('.tally .pen-complaint b').innerText(), '1');
  assert.deepEqual(asked, []);
  await done();
});

test('the example opens every screen without errors, at desktop and phone width', async () => {
  const { page, asked, done } = await open();
  await start(page, '#/sample');
  await page.waitForSelector('.quote');
  for (const width of [2560, 1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    for (const v of ['posts', 'highlights', 'themes', 'trends', 'compare', 'places', 'brief', 'add', 'video', 'settings', '']) {
      await page.goto(`${site.url}/app/#/${v}`);
      await page.waitForFunction(() => !document.querySelector('#main').classList.contains('busy'));
      await page.waitForTimeout(80);
      assert.equal(await page.locator('text=couldn\'t open').count(), 0, v);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${v} scrolls sideways at ${width}px`);
      const middle = await page.evaluate(() => { const b = document.querySelector('#main').getBoundingClientRect(); return Math.abs((b.left + b.right) / 2 - document.documentElement.clientWidth / 2); });
      assert.ok(middle < 2, `${v} is off centre at ${width}px`);
    }
  }
  assert.deepEqual(asked, []);
  await done();
});

test('the first screen says what is missing instead of failing later', async () => {
  const { page, done } = await open({ route: () => ({ data: [] }) });
  await start(page);
  const problem = () => page.locator('.problem').innerText();
  await page.click('.searchbox button');
  assert.equal(await problem(), 'Type what you want to know about.');
  await page.fill('#words', 'sync');
  await only(page);
  await page.click('.searchbox button');
  assert.equal(await problem(), 'Pick at least one platform.');
  await only(page, 'Reddit');
  await page.click('.searchbox button');
  assert.equal(await problem(), 'Name at least one subreddit to search, or turn Reddit off.');
  await page.click('button:has-text("Whole subreddit")');
  await page.click('button:has-text("Get this subreddit")');
  assert.equal(await problem(), 'Type the name of a subreddit.');
  await done();
});

test('Reddit search: pages through posts, reads replies, and survives a reload', async () => {
  const { page, asked, done } = await open({ route: (u) => {
    if (u.pathname.endsWith('/posts/search')) {
      if (u.searchParams.get('subreddit') === 'AskReddit') return { data: [post('q', 'x')] };
      const before = Number(u.searchParams.get('before')) || 0;
      if (!before) return { data: Array.from({ length: 100 }, (_, i) => post(`a${i}`, `Post number ${i} about sync`, { created_utc: 1750009999 - i, num_comments: i < 10 ? 2 : 0 })) };
      return { data: [post('zz', 'An older post', { num_comments: 0 })] };
    }
    if (u.pathname.endsWith('/comments/tree')) { const id = u.searchParams.get('link_id'); return { data: [{ kind: 't1', data: { id: `c${id}`, body: 'It keeps losing my notes.', link_id: `t3_${id}`, parent_id: `t3_${id}`, score: 5, author: 'someone', created_utc: 1750010000, replies: { kind: 'Listing', data: { children: [{ kind: 't1', data: { id: `d${id}`, body: '[removed]', link_id: `t3_${id}`, author: 'x', created_utc: 1750010001 } }] } } } }] }; }
    return { data: [] };
  } });
  await start(page);
  await only(page, 'Reddit');
  await page.fill('#words', 'sync');
  await page.fill('#subs', 'r/NoteTaking');
  await search(page);
  assert.match(await headText(page), /^sync\n111 posts and replies from Reddit/);
  assert.ok(asked.some((u) => u.includes('subreddit=NoteTaking') && u.includes('query=sync')));
  assert.ok(asked.some((u) => u.includes(`before=${1750009999 - 99}`)));
  await page.reload();
  await page.waitForSelector('.quote');
  assert.match(await headText(page), /111 posts and replies/);
  await page.fill('#filter', '"losing my notes"');
  await page.waitForSelector('.quote mark.match');
  assert.match(await page.locator('#main summary').first().innerText(), /^10 results from 1 person/);
  assert.equal((await page.content()).includes('someone'), false, 'usernames must not appear');
  await done();
});

/** A small subreddit: 230 posts, each with a chain of three replies, served by date like the real archive. */
function subreddit() {
  const now = Math.floor(Date.now() / 1000) - 1000;
  const posts = Array.from({ length: 230 }, (_, i) => post(`p${i}`, `Post ${i}`, { created_utc: now - i * 3000, num_comments: 3 }));
  const comments = posts.flatMap((p, i) => [0, 1, 2].map((d) => ({ id: `c${i}_${d}`, body: `Level ${d + 1} on post ${i}`, link_id: `t3_${p.id}`, parent_id: d ? `t1_c${i}_${d - 1}` : `t3_${p.id}`, subreddit: 'NoteTaking', score: 3 - d, author: `a${d}`, created_utc: p.created_utc + 100 + d })));
  const older = post('old1', 'An older post', { created_utc: now - 9e6 });
  comments.push({ id: 'late', body: 'Late reply', link_id: 't3_old1', parent_id: 't3_old1', subreddit: 'NoteTaking', score: 1, author: 'z', created_utc: now });
  const page = (rows, u) => ({ data: rows.filter((r) => r.created_utc < Number(u.searchParams.get('before'))).sort((a, b) => b.created_utc - a.created_utc).slice(0, 120) });
  return (u) => {
    if (u.pathname.endsWith('/subreddits/search')) return { data: u.searchParams.get('subreddit') === 'nope' ? [] : [{ display_name: 'NoteTaking', created_utc: now - 1e7 }] };
    if (u.searchParams.get('subreddit') === 'AskReddit') return { data: [older] };
    if (u.pathname.endsWith('/posts/search')) return page(posts, u);
    if (u.pathname.endsWith('/comments/search')) return page(comments, u);
    if (u.pathname.endsWith('/posts/ids')) return { data: u.searchParams.get('ids').split(',').includes('old1') ? [older] : [] };
    return { data: [] };
  };
}

test('a whole subreddit: every post, every reply, and replies to replies', async () => {
  const { page, asked, done } = await open({ route: subreddit() });
  await start(page);
  await page.click('button:has-text("Whole subreddit")');
  await page.fill('#whole', 'https://www.reddit.com/r/NoteTaking/');
  await page.click('button:has-text("Get this subreddit")');
  await settled(page);
  // 230 posts, 690 replies, one late reply and the older post it belongs to.
  assert.match(await headText(page), /^r\/NoteTaking\n922 posts and replies from Reddit/);
  assert.ok(asked.some((u) => u.includes('/posts/ids?ids=old1')));
  assert.match(await page.locator('#main summary').first().innerText(), /^231 posts/);
  const first = page.locator('.quote', { hasText: 'Post 7' }).first();
  await page.selectOption('select[aria-label="Order"]', 'newest');
  await page.waitForFunction(() => document.querySelector('.quote h2')?.innerText === 'Post 0');
  await first.locator('button:has-text("Show 3 replies")').click();
  assert.equal(await first.locator('.reply .reply .reply .said').innerText(), 'Level 3 on post 7');
  await first.locator('.reply summary').first().click();
  assert.equal(await first.locator('.reply .reply').first().isVisible(), false);
  await page.click('summary:has-text("Download")');
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Posts with all their replies")')]);
  const text = await readFile(await d.path(), 'utf8');
  assert.match(text, /\n- \(3\) Level 1 on post 7\n {2}- \(2\) Level 2 on post 7\n {4}- \(1\) Level 3 on post 7\n/);
  assert.equal((text.match(/\n## /g) ?? []).length, 231);
  await page.goto(`${site.url}/app/#/`);
  await page.click('button:has-text("Whole subreddit")');
  await page.fill('#whole', 'nope');
  await page.click('button:has-text("Get this subreddit")');
  await page.waitForSelector('text=The archive doesn\'t have a subreddit called r/nope.');
  await done();
});

test('a whole Lemmy community keeps its nesting and respects the period', async () => {
  const at = (daysAgo) => new Date(Date.now() - daysAgo * 864e5).toISOString();
  const base = { creator: { name: 'c', actor_id: 'https://lemmy.world/u/c' }, community: { name: 'tech', actor_id: 'https://lemmy.world/c/tech' } };
  const p = (id, days) => ({ id, name: `Lemmy post ${id}`, published: at(days), ap_id: `https://lemmy.world/post/${id}` });
  const { page, asked, done } = await open({ route: (u) => {
    if (u.host !== 'lemmy.world') return { data: [] };
    if (u.pathname.endsWith('/post/list')) return { posts: [{ ...base, post: p(1, 2), counts: { score: 4, comments: 2 } }, { ...base, post: p(2, 400), counts: { score: 1, comments: 0 } }] };
    if (u.pathname.endsWith('/comment/list')) return { comments: [{ ...base, post: p(1, 2), comment: { id: 11, content: 'Answer to the answer', path: '0.10.11', published: at(1), ap_id: 'https://lemmy.world/comment/11' }, counts: { score: 1, child_count: 0 } }, { ...base, post: p(1, 2), comment: { id: 10, content: 'An answer', path: '0.10', published: at(1.5), ap_id: 'https://lemmy.world/comment/10' }, counts: { score: 2, child_count: 1 } }] };
    return null;
  } });
  await start(page);
  await page.click('button:has-text("Whole subreddit")');
  await page.locator('.chip', { hasText: 'Lemmy' }).click();
  await page.fill('#whole', '!tech@lemmy.world');
  await page.click('button:has-text("Get this community")');
  await settled(page);
  assert.match(await headText(page), /^tech@lemmy.world\n3 posts and replies from Lemmy/);
  assert.ok(asked.some((u) => u.includes('community_name=tech%40lemmy.world')));
  await page.click('button:has-text("Show 2 replies")');
  assert.equal(await page.locator('.reply .reply .said').innerText(), 'Answer to the answer');
  await done();
});

test('the other sources each deliver', async () => {
  const { page, asked, done } = await open({ route: (u) => {
    if (u.host === 'hn.algolia.com') return u.pathname.includes('/items/') ? { id: 1, type: 'story', created_at_i: 1750000000, title: 'Story', points: 9, author: 'a', children: [{ id: 2, type: 'comment', created_at_i: 1750000001, author: 'b', text: '<p>I switched from X to Y</p>', story_id: 1, parent_id: 1, children: [] }] } : { hits: [{ objectID: '1', _tags: ['story'], title: 'Story', points: 9, num_comments: 1, author: 'a', created_at_i: 1750000000, url: 'https://ex.org' }], nbPages: 1 };
    if (u.host === 'api.stackexchange.com') return u.pathname.includes('/answers') ? { items: [{ answer_id: 8, question_id: 7, body: '<p>Use the workaround</p>', score: 3, creation_date: 1750000000, owner: { display_name: 'x' } }], has_more: false } : { items: [{ question_id: 7, title: 'How &quot;to&quot;', body: '<p>q</p>', score: 1, answer_count: 1, creation_date: 1750000000, link: 'https://stackoverflow.com/questions/7/how', owner: { display_name: 'y' } }], has_more: false };
    if (u.host === 'lemmy.world') { const p = { post: { id: 5, name: 'A post', published: '2025-06-01T00:00:00Z', ap_id: 'https://lemmy.world/post/5' }, creator: { name: 'c', actor_id: 'https://lemmy.world/u/c' }, community: { name: 'tech', actor_id: 'https://lemmy.world/c/tech' }, counts: { score: 4, comments: 1 } }; return u.pathname.endsWith('/comment/list') ? { comments: [{ ...p, comment: { id: 6, content: 'Too expensive', published: '2025-06-01T01:00:00Z', ap_id: 'https://lemmy.world/comment/6' }, counts: { score: 2, child_count: 0 } }] } : u.searchParams.get('type_') === 'Posts' ? { posts: [p], comments: [] } : { posts: [], comments: [] }; }
    if (u.host === 'api.github.com') return u.pathname.includes('/comments') ? [{ html_url: 'https://github.com/a/b/issues/3#issuecomment-1', id: 1, body: 'Same here', user: { login: 'q' }, created_at: '2025-06-01T00:00:00Z' }] : { items: [{ html_url: 'https://github.com/a/b/issues/3', number: 3, title: 'Crash on start', body: 'It keeps crashing', user: { login: 'u' }, comments: 1, comments_url: 'https://api.github.com/repos/a/b/issues/3/comments', created_at: '2025-06-01T00:00:00Z' }] };
    return null;
  } });
  await start(page);
  await page.fill('#words', 'thing');
  await only(page, 'Hacker News', 'Stack Exchange', 'Lemmy', 'GitHub');
  await search(page);
  assert.match(await headText(page), /^thing\n8 posts and replies from .*Hacker News/);
  assert.ok(asked.some((u) => u.includes('repo') === false && u.includes('is%3Aissue')));
  await page.goto(`${site.url}/app/#/compare`);
  await page.fill('#c-0', 'X'); await page.fill('#c-1', 'Y');
  await page.click('button:text-is("Compare")');
  await page.waitForSelector('text=X to Y');
  await done();
});

test('YouTube: needs a key, keeps it private, stays out of the counts', async () => {
  const { page, asked, done } = await open({ route: (u) => u.pathname.endsWith('/videos') ? { items: [{ kind: 'youtube#video', id: 'dQw4w9WgXcQ', snippet: { title: 'A video', channelTitle: 'Chan', description: 'd', publishedAt: '2025-01-01T00:00:00Z' }, statistics: { commentCount: '1' } }] }
    : u.pathname.endsWith('/commentThreads') ? { items: [{ kind: 'youtube#commentThread', id: 'T', snippet: { videoId: 'dQw4w9WgXcQ', totalReplyCount: 0, topLevelComment: { kind: 'youtube#comment', id: 'T', snippet: { videoId: 'dQw4w9WgXcQ', textOriginal: 'This drives me crazy <img src=x onerror=alert(1)>', likeCount: 2, publishedAt: '2025-01-02T00:00:00Z', authorDisplayName: '@who' } } } }] } : null });
  await start(page);
  await only(page, 'YouTube');
  await page.fill('#words', 'reviews');
  await search(page);
  assert.match(await headText(page), /YouTube needs your free API key/);
  await page.click('text=New search');
  await page.fill('#yt-key', 'AIzaTEST');
  await page.click('text=Save key');
  await page.fill('#videos', 'https://youtu.be/dQw4w9WgXcQ');
  await search(page);
  assert.match(await headText(page), /2 posts and replies from YouTube/);
  assert.ok(asked.every((u) => u.startsWith('https://www.googleapis.com/')));
  await page.fill('#filter', 'crazy');
  await page.waitForSelector('.quote mark.match');
  assert.match(await page.locator('.quote .said').first().innerText(), /<img src=x onerror=alert\(1\)>/);
  await page.goto(`${site.url}/app/#/highlights`);
  await page.waitForSelector('.pens');
  assert.equal(await page.locator('.pen-complaint b').innerText(), '0');
  await done();
});

test('failures are explained, and what arrived is kept', async () => {
  let calls = 0;
  const { page, done } = await open({ errors: ['Failed to load resource', 'ERR_FAILED'], route: (u) => {
    if (u.searchParams.get('subreddit') === 'AskReddit') return { data: [post('q', 'x')] };
    if (u.pathname.endsWith('/posts/search')) { calls++; if (calls === 1) return { data: Array.from({ length: 100 }, (_, i) => post(`b${i}`, `T${i}`, { created_utc: 1750009999 - i })) }; return { status: 400, body: { error: 'nope' } }; }
    if (u.host.startsWith('arctic')) return { data: [] };
    return { status: 429, headers: { 'retry-after': '4000' }, body: {} };
  } });
  await start(page);
  await only(page, 'Reddit', 'Hacker News');
  await page.fill('#words', 'x');
  await page.fill('#subs', 'NoteTaking');
  await search(page);
  const text = await headText(page);
  assert.match(text, /Very busy subreddits don't support word searches/);
  assert.match(text, /Kept 100 items/);
  assert.match(text, /Hacker News's request limit is used up. Try again later today./);
  await page.locator('.job button:has-text("Dismiss")').first().click();
  assert.equal(await page.locator('.job').count(), 1);
  await done();
});

test('a Reddit outage is announced before anyone searches', async () => {
  const { page, done } = await open({ errors: ['Failed to load resource'], route: () => ({ status: 500, body: { data: null, error: 'Technical difficulties' } }) });
  await start(page);
  await only(page, 'Reddit');
  await page.waitForSelector('text=Reddit search is down right now.');
  await page.click('text=open saved threads or your Reddit export');
  await page.waitForSelector('text=Drop files here');
  await page.goto(`${site.url}/app/#/settings`);
  await page.click('#check');
  await page.waitForSelector('text=The Reddit archive is down right now and says “Technical difficulties”.', { timeout: 8000 });
  await done();
});

test('a search can be stopped, updated later, and found again', async () => {
  let n = 0;
  const { page, done } = await open({ route: async (u) => {
    if (u.searchParams.get('subreddit') === 'AskReddit') return { data: [post('q', 'x')] };
    if (u.pathname.includes('tree')) { await new Promise((r) => { setTimeout(r, 400); }); return { data: [] }; }
    if (!u.pathname.endsWith('/posts/search')) return { data: [] };
    n++;
    return { data: Array.from({ length: n > 1 ? 32 : 30 }, (_, i) => post(`c${i}`, `T${i}`)) };
  } });
  await start(page);
  await only(page, 'Reddit');
  await page.fill('#words', 'notes');
  await page.fill('#subs', 'NoteTaking');
  await page.click('.searchbox button');
  await page.waitForSelector('text=Reading replies, post');
  assert.ok(await page.locator('.quote').count() > 0, 'posts show while replies are still arriving');
  await page.click('button:has-text("Stop")');
  await page.waitForSelector('text=Stopped. Kept 30 items');
  await page.click('button:has-text("Add more")');
  await page.click('button:has-text("Check for new")');
  await page.waitForSelector('text=32 items, just now', { timeout: 40000 });
  await page.click('text=New search');
  await page.click('.recent button.name:has-text("notes")');
  await page.waitForSelector('.quote');
  assert.match(await headText(page), /^notes\n32 posts/);
  await done();
});

test('files: archives, exports, pages, spreadsheets, transcripts and junk', async () => {
  const { page, asked, done } = await open({ route: (u) => (u.pathname.endsWith('/posts/ids') ? { data: u.searchParams.get('ids').split(',').map((id) => post(id.replace('t3_', ''), 'A saved post')) } : null) });
  await start(page);
  assert.match(await add(page, 'dump.zst', await readFile(new URL('./fixtures/dump.zst', import.meta.url))), /^dump\n40 posts and replies from files/);
  assert.match(await add(page, 'reviews.csv', 'date,rating,review\n2025-01-01,1,"Crashes, always"\n2025-01-02,5,Love it\n'), /2 posts and replies/);
  assert.match(await add(page, 'talk.vtt', 'WEBVTT\n\n00:01.000 --> 00:02.000\nHello there\n'), /1 post or reply/);
  await page.waitForSelector('text=Hello there');
  assert.match(await add(page, 'thread.html', '<shreddit-post id="t3_q1" post-title="Saved" permalink="/r/a/comments/q1/x/" subreddit-prefixed-name="r/a"></shreddit-post><shreddit-comment thingid="t1_k" author="z" score="3"><div slot="comment"><p>Hello</p></div><shreddit-comment thingid="t1_m" author="y" score="1"><div slot="comment"><p>Nested</p></div></shreddit-comment></shreddit-comment>'), /3 posts and replies/);
  await page.click('button:has-text("Show 2 replies")');
  assert.equal(await page.locator('.reply .reply .said').innerText(), 'Nested');
  assert.match(await add(page, 'saved_posts.csv', 'id,permalink\nsv1,x\nsv2,y\n'), /2 saved items here by id only/);
  assert.equal(asked.length, 0, 'nothing is sent until asked');
  await page.click('button:has-text("Get their text from the Reddit archive")');
  await page.waitForSelector('text=A saved post');
  assert.match(await headText(page), /2 posts and replies/);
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

test('large archives are filtered as they are read', async () => {
  const { page, done } = await open();
  await start(page);
  const lines = Array.from({ length: 30000 }, (_, i) => JSON.stringify({ ...post(`k${i.toString(36)}`, `Post ${i} about ${i % 100 ? 'dogs' : 'cats'}`), selftext: 'x'.repeat(200) })).join('\n');
  const text = await add(page, 'big.jsonl', lines, async () => { await page.click('text=Only part of a big archive'); await page.fill('#sv-w', 'cats'); });
  assert.match(text, /^big\n300 posts and replies/);
  await done();
});

test('evidence, brief, downloads and backups round-trip', async () => {
  const { page, done } = await open();
  await start(page, '#/sample');
  await page.goto(`${site.url}/app/#/highlights`);
  await page.waitForSelector('.quote');
  await page.locator('.quote button:has-text("Add to brief")').first().click();
  await page.locator('.quote button:has-text("Whole conversation")').first().click();
  await page.waitForSelector('.panel .focus');
  await page.keyboard.press('Escape');
  await page.goto(`${site.url}/app/#/brief?q=Quillo`);
  await page.waitForSelector('.md blockquote');
  await page.fill('#pin-0', 'The clearest example');
  await page.waitForSelector('.md :text("The clearest example")');
  await page.selectOption('#b-len', '4000');
  await page.waitForFunction(() => /about [\d,]+ tokens/.test(document.querySelector('#main').innerText));
  const save = async (click) => { const [d] = await Promise.all([page.waitForEvent('download'), click()]); return { name: d.suggestedFilename(), text: await readFile(await d.path(), 'utf8') }; };
  const from = (menu, item) => async () => { await page.click(`summary:has-text("${menu}")`); await page.click(`.menu-list button:has-text("${item}")`); };
  const md = await save(() => page.click('button:has-text("Download brief")'));
  assert.match(md.text, /^# Sample: notes apps/);
  assert.match(md.text, /## Sources\n\n\[1\] /);
  const csv = await save(from('Download', 'Spreadsheet'));
  assert.match(csv.text, /^\uFEFFsource,community,kind,date/);
  const file = await save(from('More', 'Save a backup file'));
  assert.equal(file.name, 'sample-notes-apps.overheard.json');
  assert.ok(!file.text.includes('"salt"'));
  await add(page, file.name, file.text);
  await page.waitForSelector('text=Opened “Sample: notes apps”');
  await page.goto(`${site.url}/app/#/brief`);
  await page.waitForSelector('#pin-0');
  assert.equal(await page.inputValue('#pin-0'), 'The clearest example');
  await done();
});

test('searches are separate, can be deleted, and deleting everything leaves nothing', async () => {
  const { page, done } = await open();
  await start(page, '#/sample');
  await page.waitForSelector('.quote');
  assert.match(await add(page, 'other.csv', 'text\nSomething else entirely here\n'), /^other\n1 post/);
  await page.click('text=New search');
  await page.waitForSelector('.recent li');
  assert.equal(await page.locator('.recent li').count(), 2);
  await page.click('button[aria-label="Delete other"]');
  await page.click('dialog button:text-is("Delete")');
  await page.waitForFunction(() => document.querySelectorAll('.recent li').length === 1);
  await page.click('.recent button.name');
  await page.waitForSelector('.quote');
  assert.match(await headText(page), /86 posts and replies/);
  await page.goto(`${site.url}/app/#/settings`);
  await page.click('button:has-text("Delete everything")');
  await Promise.all([page.waitForNavigation(), page.click('dialog button:has-text("Delete everything")')]);
  await page.waitForSelector('text=Look at an example');
  await done();
});

test('switching screens quickly always ends on the last one', async () => {
  const { page, done } = await open();
  await start(page, '#/sample');
  await page.waitForSelector('.quote');
  const views = ['add', 'settings', 'brief', 'posts', 'add', 'video', 'themes', 'compare', 'highlights', 'places', 'trends'];
  const marks = { add: 'text=Add to “', settings: 'text=Are the platforms answering?', brief: '#b-len', posts: '.quote', video: '#v-file', themes: '.theme', compare: '#c-0', highlights: '.pens', places: 'text=Sites and tools', trends: '.chart' };
  for (let round = 0; round < 6; round++) {
    const last = views[(round * 5 + 6) % views.length];
    await page.evaluate(async ([list, end]) => { for (const v of [...list, end]) { location.hash = `#/${v}`; await new Promise((r) => { setTimeout(r, Math.random() * 12); }); } }, [views, last]);
    await page.waitForFunction(() => !document.querySelector('#main').classList.contains('busy'));
    await page.waitForTimeout(150);
    assert.ok(await page.locator(`#main >> ${marks[last]}`).count(), `${last} should be showing`);
    const others = Object.entries(marks).filter(([k]) => k !== last && k !== 'posts');
    for (const [k, m] of others) assert.equal(await page.locator(`#main >> ${m}`).count(), 0, `${k} is showing on ${last}`);
  }
  await done();
});

test('the engine recovers from a crash and keeps the collection', async () => {
  const { page, done } = await open({ errors: ['Engine stopped'] });
  await start(page, '#/sample');
  await page.waitForSelector('.quote');
  const msg = await page.evaluate(async () => {
    const { app } = await import('../js/state.js');
    try { await app.engine.call('crash'); return 'no error'; } catch (e) { return e.message; }
  });
  assert.match(msg, /more than this browser tab could hold/);
  assert.equal(await page.evaluate(async () => (await (await import('../js/state.js')).app.engine.call('overview')).items), 86);
  await done();
});

test('video: finds the changed screens and packs them with the transcript', async () => {
  const { page, done } = await open();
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
  await page.click('button:has-text("Search this transcript")');
  await page.waitForSelector('text=first screen second screen third');
  await done();
});

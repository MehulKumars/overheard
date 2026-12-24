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

const start = async (page, hash = '#/collect') => { await page.goto(`${site.url}/app/${hash}`); await page.waitForSelector('#main h1'); };
const only = async (page, name) => { for (const k of await page.locator('.kind input:checked').all()) await k.uncheck(); await page.locator('.kind', { hasText: name }).locator('input').check(); };
const settled = (page) => page.waitForFunction(() => document.querySelector('.run') && !document.querySelector('.run progress'), null, { timeout: 30000 });
const runText = (page) => page.locator('.run').first().innerText();
const add = async (page, name, body) => { await page.setInputFiles('#files', { name, mimeType: 'application/octet-stream', buffer: Buffer.isBuffer(body) ? body : Buffer.from(body) }); await settled(page); return runText(page); };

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

test('the sample opens every screen without errors, at desktop and phone width', async () => {
  const { page, asked, done } = await open();
  await start(page, '#/sample');
  await page.waitForSelector('.pens');
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    for (const v of ['collect', 'read', 'signals', 'themes', 'trends', 'compare', 'places', 'video', 'brief', 'settings']) {
      await page.goto(`${site.url}/app/#/${v}`);
      await page.waitForFunction((x) => document.querySelector('#main h1') && !document.querySelector('#main').classList.contains('busy') && location.hash.includes(x), v);
      await page.waitForTimeout(80);
      assert.equal(await page.locator('text=couldn\'t open').count(), 0, v);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${v} scrolls sideways at ${width}px`);
    }
  }
  assert.deepEqual(asked, []);
  await done();
});

test('Reddit archive: pages through posts, reads threads, and survives a reload', async () => {
  const { page, asked, done } = await open({ route: (u) => {
    if (u.pathname.endsWith('/posts/search')) {
      const before = Number(u.searchParams.get('before')) || 0;
      if (!before) return { data: Array.from({ length: 100 }, (_, i) => post(`a${i}`, `Post number ${i} about sync`, { created_utc: 1750009999 - i })) };
      return { data: [post('zz', 'An older post')] };
    }
    if (u.pathname.endsWith('/comments/tree')) { const id = u.searchParams.get('link_id'); return { data: [{ kind: 't1', data: { id: `c${id}`, body: 'It keeps losing my notes.', link_id: `t3_${id}`, parent_id: `t3_${id}`, score: 5, author: 'someone', created_utc: 1750010000, replies: { kind: 'Listing', data: { children: [{ kind: 't1', data: { id: `d${id}`, body: '[removed]', link_id: `t3_${id}`, author: 'x', created_utc: 1750010001 } }, { kind: 'more', data: { children: ['q'] } }] } } } }] }; }
    return { data: [] };
  } });
  await start(page);
  await only(page, 'Reddit archive');
  await page.fill('#words', 'sync');
  await page.fill('#reddit-subs', 'r/NoteTaking');
  await page.selectOption('#reddit-threads', '10');
  await page.click('button[type=submit]:has-text("Collect")');
  await page.waitForSelector('.run');
  await settled(page);
  assert.match(await runText(page), /Reddit archive: r\/NoteTaking “sync”\s+Added 111 items, 10 deleted items skipped\./);
  assert.ok(asked.some((u) => u.includes('subreddit=NoteTaking') && u.includes('query=sync')));
  assert.ok(asked.some((u) => u.includes(`before=${1750009999 - 99}`)));
  await page.reload();
  await page.waitForSelector('#nav');
  await page.waitForFunction(() => document.querySelector('#nav').innerText.includes('111'));
  await page.goto(`${site.url}/app/#/read?q=${encodeURIComponent('"losing my notes"')}`);
  await page.waitForSelector('.quote mark.match');
  assert.match(await page.locator('#main header p').innerText(), /^10 items from 1 person/);
  assert.equal((await page.content()).includes('someone'), false, 'usernames must not appear');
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
  for (const s of ['Stack Exchange', 'Lemmy', 'GitHub issues']) await page.locator('.kind', { hasText: s }).locator('input').check();
  await page.click('button:has-text("Collect from 4 sources")');
  await page.waitForFunction(() => document.querySelectorAll('.run').length === 4 && !document.querySelector('.run progress'), null, { timeout: 30000 });
  const text = await page.locator('.runs').innerText();
  assert.equal((text.match(/Added 2 items/g) ?? []).length, 4, text);
  assert.ok(asked.some((u) => u.includes('repo') === false && u.includes('is%3Aissue')));
  await page.goto(`${site.url}/app/#/compare`);
  await page.fill('#c-0', 'X'); await page.fill('#c-1', 'Y');
  await page.click('button:has-text("Compare")');
  await page.waitForSelector('text=X to Y');
  await done();
});

test('YouTube: needs a key, keeps it private, stays out of the counts', async () => {
  const { page, asked, done } = await open({ route: (u) => u.pathname.endsWith('/videos') ? { items: [{ kind: 'youtube#video', id: 'dQw4w9WgXcQ', snippet: { title: 'A video', channelTitle: 'Chan', description: 'd', publishedAt: '2025-01-01T00:00:00Z' }, statistics: { commentCount: '1' } }] }
    : u.pathname.endsWith('/commentThreads') ? { items: [{ kind: 'youtube#commentThread', id: 'T', snippet: { videoId: 'dQw4w9WgXcQ', totalReplyCount: 0, topLevelComment: { kind: 'youtube#comment', id: 'T', snippet: { videoId: 'dQw4w9WgXcQ', textOriginal: 'This drives me crazy <img src=x onerror=alert(1)>', likeCount: 2, publishedAt: '2025-01-02T00:00:00Z', authorDisplayName: '@who' } } } }] } : null });
  await start(page);
  await only(page, 'YouTube comments');
  await page.fill('#youtube-videos', 'https://youtu.be/dQw4w9WgXcQ');
  await page.click('button[type=submit]:has-text("Collect")');
  await page.waitForSelector('text=Add your YouTube API key first.');
  await page.fill('#yt-key', 'AIzaTEST');
  await page.click('text=Save key');
  await page.click('button[type=submit]:has-text("Collect")');
  await page.waitForSelector('text=Added 2 items');
  assert.ok(asked.every((u) => u.startsWith('https://www.googleapis.com/')));
  await page.goto(`${site.url}/app/#/read?q=crazy`);
  await page.waitForSelector('.quote');
  assert.match(await page.locator('.quote .said').first().innerText(), /<img src=x onerror=alert\(1\)>/);
  await page.goto(`${site.url}/app/#/signals`);
  await page.waitForSelector('.pens');
  assert.equal(await page.locator('.pen-complaint b').innerText(), '0');
  await done();
});

test('failures are explained, and what arrived is kept', async () => {
  let calls = 0;
  const { page, done } = await open({ errors: ['Failed to load resource', 'ERR_FAILED'], route: (u) => {
    if (u.host.startsWith('arctic')) { calls++; if (calls === 1) return { data: Array.from({ length: 100 }, (_, i) => post(`b${i}`, `T${i}`, { created_utc: 1750009999 - i })) }; return { status: 400, body: { error: 'nope' } }; }
    return { status: 429, headers: { 'retry-after': '4000' }, body: {} };
  } });
  await start(page);
  await only(page, 'Reddit archive');
  await page.fill('#reddit-subs', 'NoteTaking');
  await page.click('button[type=submit]:has-text("Collect")');
  await page.waitForSelector('text=Very busy subreddits don\'t support word searches');
  assert.match(await runText(page), /Kept 100 items/);
  await only(page, 'Hacker News');
  await page.fill('#words', 'x');
  await page.click('button[type=submit]:has-text("Collect")');
  await page.waitForSelector('text=Hacker News\'s request limit is used up. Try again later today.');
  await page.fill('#words', '');
  await page.click('button[type=submit]:has-text("Collect")');
  await page.waitForSelector('text=Hacker News needs words to search for.');
  await done();
});

test('an archive outage is explained, with what to do instead', async () => {
  const { page, done } = await open({ errors: ['Failed to load resource'], route: () => ({ status: 500, body: { data: null, error: 'Technical difficulties' } }) });
  await start(page, '#/settings');
  await page.click('#check');
  await page.waitForSelector('text=The Reddit archive is down right now and says “Technical difficulties”. Try again later.', { timeout: 8000 });
  await page.goto(`${site.url}/app/#/collect`);
  await page.waitForSelector('.kinds');
  await page.clock.install();
  await only(page, 'Reddit archive');
  await page.fill('#reddit-subs', 'NoteTaking');
  await page.click('button[type=submit]:has-text("Collect")');
  for (let i = 0; i < 12; i++) { await page.waitForTimeout(60); await page.clock.runFor(20000); }
  await page.waitForSelector('text=you can still add your Reddit export');
  await done();
});

test('a collection can be stopped and run again', async () => {
  let n = 0;
  const { page, done } = await open({ route: async (u) => { if (u.pathname.includes('subreddits')) return { data: [] }; if (u.pathname.includes('tree')) { await new Promise((r) => { setTimeout(r, 400); }); return { data: [] }; } n++; return { data: Array.from({ length: n > 1 ? 32 : 30 }, (_, i) => post(`c${i}`, `T${i}`)) }; } });
  await start(page);
  await only(page, 'Reddit archive');
  await page.fill('#reddit-subs', 'NoteTaking');
  await page.click('button[type=submit]:has-text("Collect")');
  await page.waitForSelector('text=Reading comments, thread');
  await page.click('button:has-text("Stop")');
  await page.waitForSelector('text=Stopped. Kept 30 items');
  await page.click('button:has-text("Check for new")');
  await page.waitForSelector('text=2 new items since last time', { timeout: 30000 });
  await done();
});

test('files: archives, exports, pages, spreadsheets, transcripts and junk', async () => {
  const { page, asked, done } = await open({ route: (u) => (u.pathname.endsWith('/posts/ids') ? { data: u.searchParams.get('ids').split(',').map((id) => post(id.replace('t3_', ''), 'A saved post')) } : null) });
  await start(page);
  assert.match(await add(page, 'dump.zst', await readFile(new URL('./fixtures/dump.zst', import.meta.url))), /Added 40 items/);
  assert.match(await add(page, 'reviews.csv', 'date,rating,review\n2025-01-01,1,"Crashes, always"\n2025-01-02,5,Love it\n'), /Added 2 items/);
  assert.match(await add(page, 'talk.vtt', 'WEBVTT\n\n00:01.000 --> 00:02.000\nHello there\n'), /Transcript\. Added 1 item/);
  assert.match(await add(page, 'thread.html', '<shreddit-post id="t3_q1" post-title="Saved" permalink="/r/a/comments/q1/x/" subreddit-prefixed-name="r/a"></shreddit-post><shreddit-comment thingid="t1_k" author="z" score="3"><div slot="comment"><p>Hello</p></div></shreddit-comment>'), /Saved Reddit page\. Added 2 items/);
  assert.match(await add(page, 'saved_posts.csv', 'id,permalink\nsv1,x\nsv2,y\n'), /2 saved items here by id only/);
  assert.equal(asked.length, 0, 'nothing is sent until asked');
  await page.click('button:has-text("Fetch the text from the Reddit archive")');
  await page.waitForSelector('text=Saved items, filled in from the Reddit archive');
  await page.waitForSelector('text=Added 2 items');
  assert.match(await add(page, 'photo.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])), /not PDFs or images/);
  assert.match(await add(page, 'broken.json', '{"a": [1,'), /cut off or damaged/);
  assert.match(await add(page, 'empty.txt', ''), /empty/);
  assert.match(await add(page, 'page.html', '<html><body>hi</body></html>'), /isn't a Reddit thread/);
  await done();
});

test('large archives are filtered as they are read', async () => {
  const { page, done } = await open();
  await start(page);
  await page.click('text=Filter large archives while they load');
  await page.fill('#sv-w', 'cats');
  const lines = Array.from({ length: 30000 }, (_, i) => JSON.stringify({ ...post(`k${i.toString(36)}`, `Post ${i} about ${i % 100 ? 'dogs' : 'cats'}`), selftext: 'x'.repeat(200) })).join('\n');
  assert.match(await add(page, 'big.jsonl', lines), /Added 300 items\. 29,700 lines didn't match your filter/);
  await done();
});

test('evidence, brief, exports and project files round-trip', async () => {
  const { page, done } = await open();
  await start(page, '#/sample');
  await page.waitForSelector('.quote');
  await page.locator('.quote button:has-text("Add to brief")').first().click();
  await page.locator('.quote button:has-text("Whole thread")').first().click();
  await page.waitForSelector('.panel .reply.focus');
  await page.keyboard.press('Escape');
  await page.goto(`${site.url}/app/#/brief?q=Quillo`);
  await page.waitForSelector('.md blockquote');
  await page.fill('#pin-0', 'The clearest example');
  await page.waitForSelector('.md :text("The clearest example")');
  await page.selectOption('#b-len', '4000');
  await page.waitForFunction(() => /about [\d,]+ tokens/.test(document.querySelector('.two').innerText));
  const save = async (label) => { const [d] = await Promise.all([page.waitForEvent('download'), page.click(`button:text-is("${label}")`)]); return { name: d.suggestedFilename(), text: await readFile(await d.path(), 'utf8') }; };
  const md = await save('Download');
  assert.match(md.text, /^# My first project/);
  assert.match(md.text, /## Sources\n\n\[1\] /);
  const csv = await save('CSV');
  assert.match(csv.text, /^\uFEFFsource,community,kind,date/);
  await page.goto(`${site.url}/app/#/settings`);
  const file = await save('Save project file');
  assert.equal(file.name, 'my-first-project.overheard.json');
  assert.ok(!file.text.includes('"salt"'));
  await page.setInputFiles('#pf', { name: file.name, mimeType: 'application/json', buffer: Buffer.from(file.text) });
  await page.waitForSelector('text=Opened “My first project”');
  assert.equal(await page.locator('#project option').count(), 3);
  await page.goto(`${site.url}/app/#/brief`);
  await page.waitForSelector('#pin-0');
  assert.equal(await page.inputValue('#pin-0'), 'The clearest example');
  await done();
});

test('projects are separate, and deleting everything leaves nothing', async () => {
  const { page, done } = await open();
  await start(page, '#/sample');
  await page.waitForSelector('.pens');
  await page.selectOption('#project', '+');
  await page.fill('#pb-in', 'Second');
  await page.click('dialog button:has-text("Create project")');
  await page.waitForFunction(() => document.title.includes('Second'));
  await page.goto(`${site.url}/app/#/themes`);
  await page.waitForSelector('text=Nothing collected yet');
  await page.selectOption('#project', { label: 'My first project' });
  await page.waitForFunction(() => document.querySelector('#nav').innerText.includes('86'));
  await page.goto(`${site.url}/app/#/settings`);
  await page.click('button:has-text("Delete everything")');
  await Promise.all([page.waitForNavigation(), page.click('dialog button:has-text("Delete everything")')]);
  await page.waitForSelector('#nav a');
  assert.equal(await page.locator('#project option').count(), 2);
  assert.ok(!(await page.locator('#nav').innerText()).includes('86'));
  await done();
});

test('switching screens quickly always ends on the last one', async () => {
  const { page, done } = await open();
  await start(page, '#/sample');
  await page.waitForSelector('.pens');
  const views = ['collect', 'settings', 'brief', 'read', 'collect', 'video', 'themes', 'compare', 'collect', 'places', 'trends'];
  for (let round = 0; round < 6; round++) {
    const last = views[(round * 5 + 6) % views.length];
    await page.evaluate(async ([list, end]) => { for (const v of [...list, end]) { location.hash = `#/${v}`; await new Promise((r) => { setTimeout(r, Math.random() * 12); }); } }, [views, last]);
    await page.waitForFunction(() => !document.querySelector('#main').classList.contains('busy'));
    await page.waitForTimeout(150);
    const title = (await page.title()).split(',')[0];
    assert.equal(await page.locator('#main h1').innerText(), title);
    assert.equal(title.toLowerCase(), last === 'places' ? 'places and links' : last);
  }
  await done();
});

test('the engine recovers from a crash and keeps the collection', async () => {
  const { page, done } = await open({ errors: ['Engine stopped'] });
  await start(page, '#/sample');
  await page.waitForSelector('.pens');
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
  await page.click('button:has-text("Add transcript to this project")');
  await page.waitForFunction(() => document.querySelector('#nav').innerText.match(/Read\s+1/));
  await done();
});

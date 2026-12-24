// The part of the app that runs on Reddit's servers. It reads Reddit through Reddit's own library, for the person
// using the app, and passes on what it finds. It keeps nothing, talks to no other service, and never writes
// anything except the post that opens the app.
//
//   find      one page of a search, across Reddit or inside one subreddit
//   posts     one page of a subreddit's posts, newest first or most voted first
//   replies   the comments under some posts, however deep they go
//   places    which of some names are real subreddits, and how big they are
import { createHmac } from 'node:crypto';
import { createServer, getServerPort, reddit } from '@devvit/web/server';

const PAGE = 100;
/** Reddit ends a request after 30 seconds and 10 MB. Stop well before, and say what's left. */
const TIME = 20000;
const MOST = 5000;
/** Comments to ask for with each post. If Reddit ever refuses that many, the app drops to an ordinary page. */
let tree = 500;
/** How many questions to have open with Reddit at once, for one request. */
const LANES = 6;

class Refused extends Error { constructor(status, message) { super(message); this.status = status; } }

const TIMES = ['hour', 'day', 'week', 'month', 'year', 'all'];
const oneOf = (x, all, otherwise) => (all.includes(x) ? x : otherwise);
const subName = (x) => { if (!/^\w{2,24}$/.test(x ?? '')) throw new Refused(400, 'That isn\'t a subreddit name.'); return x; };
const postId = (x) => { if (!/^t3_\w{1,16}$/.test(x ?? '')) throw new Refused(400, 'That isn\'t a post.'); return x; };
const commentId = (x) => { if (!/^t1_\w{1,16}$/.test(x ?? '')) throw new Refused(400, 'That isn\'t a comment.'); return x; };

/** Reddit's errors arrive as text. Turn the common ones into something a person can act on. */
function explain(error, what) {
  if (error instanceof Refused) return error;
  const m = String(error?.message ?? error);
  if (/\b429\b|too many requests|rate.?limit|RESOURCE_EXHAUSTED/i.test(m)) return new Refused(429, 'Reddit asked us to slow down.');
  if (/\b403\b|forbidden|private|quarantine|PERMISSION_DENIED/i.test(m)) return new Refused(403, `${what} is private or restricted, so it can't be read.`);
  if (/\b404\b|not.?found|banned|NOT_FOUND/i.test(m)) return new Refused(404, `${what} doesn't exist, or Reddit has closed it.`);
  return new Refused(502, `Reddit couldn't answer. It said: ${m.replace(/\s+/g, ' ').slice(0, 200)}`);
}

/** People are only ever counted, never named, so names are swapped for a code before they leave here. */
const coder = (salt) => {
  const key = String(salt ?? '').slice(0, 80) || 'none';
  return (id, name) => (!name || /^\[(deleted|removed)\]$/.test(name) ? '[deleted]' : /^AutoModerator$|\[bot\]$/i.test(name) ? 'AutoModerator' : createHmac('sha256', key).update(String(id || name)).digest('hex').slice(0, 16));
};

const GONE = /^\[ ?(deleted|removed)( by .*)? ?\]$/i;
const seconds = (d) => Math.floor(d.getTime() / 1000);
const plainPost = (p, code) => ({ id: p.id, title: p.title, selftext: p.body ?? '', subreddit: p.subredditName, author: code(p.authorId, p.authorName), score: p.score, num_comments: p.numberOfComments, created_utc: seconds(p.createdAt), permalink: p.permalink, url: p.url });
const plainComment = (c, code) => ({ id: c.id, body: c.body, link_id: c.postId, parent_id: c.parentId, subreddit: c.subredditName, author: code(c.authorId, c.authorName), score: c.score, created_utc: seconds(c.createdAt), permalink: c.permalink });

/** One page, and where the next one starts. Deleted, removed and adult posts are left out. */
async function page(listing, salt) {
  const code = coder(salt);
  await listing.get(1);
  const all = listing.children;
  return {
    posts: all.filter((p) => !p.nsfw && !p.quarantined && !p.removed && !p.removedByCategory && !GONE.test(p.body ?? '')).map((p) => plainPost(p, code)),
    // Reached back this far, whether or not the last few were passed on.
    oldest: all.length ? seconds(all.at(-1).createdAt) : null,
    next: listing.hasMore && all.length ? all.at(-1).id : null,
  };
}

async function find({ q, sub, sort, time, after, salt }) {
  const query = String(q ?? '').trim().slice(0, 500);
  if (!query) throw new Refused(400, 'There\'s nothing to search for.');
  const where = sub ? { subredditName: subName(sub) } : {};
  try {
    return await page(reddit.searchPosts({ query, ...where, sort: oneOf(sort, ['relevance', 'hot', 'top', 'new', 'comments'], 'new'), timeframe: oneOf(time, TIMES, 'all'), limit: PAGE, pageSize: PAGE, ...(after ? { after: postId(after) } : {}) }), salt);
  } catch (e) { throw explain(e, sub ? `r/${sub}` : 'That search'); }
}

async function posts({ sub, order, time, after, salt }) {
  const o = { subredditName: subName(sub), limit: PAGE, pageSize: PAGE, ...(after ? { after: postId(after) } : {}) };
  const timeframe = oneOf(time, TIMES, 'all');
  try {
    return await page(order === 'top' ? reddit.getTopPosts({ ...o, timeframe }) : order === 'controversial' ? reddit.getControversialPosts({ ...o, timeframe }) : reddit.getNewPosts(o), salt);
  } catch (e) { throw explain(e, `r/${sub}`); }
}

/** Run things a few at a time. */
function lanes(n) {
  let free = n;
  const queue = [];
  const next = () => { if (free && queue.length) { free--; queue.shift()(); } };
  return (work) => new Promise((ok, no) => { queue.push(() => work().then(ok, no).finally(() => { free++; next(); })); next(); });
}

/**
 * The comments under each post. Reddit sends the first few hundred as a tree and leaves "load more" markers
 * in it; with `deep` those are followed too. Whatever doesn't fit in one request comes back in `more`.
 */
async function replies({ of, deep, salt }) {
  if (!Array.isArray(of) || !of.length || of.length > 50) throw new Refused(400, 'Ask about 1 to 50 posts at a time.');
  const code = coder(salt);
  const stop = Date.now() + TIME;
  const lane = lanes(LANES);
  const out = { comments: [], more: [], failed: [] };
  const full = () => Date.now() > stop || out.comments.length >= MOST;
  let busy = null;
  const open = (from) => reddit.getComments({ postId: from.post, commentId: from.comment, limit: 100000, pageSize: tree, sort: 'top' });

  async function read(listing, from, first) {
    const kids = [];
    const size = tree;
    let at = 0;
    for (;;) {
      for (; at < listing.children.length; at++) {
        const c = listing.children[at];
        if (!GONE.test(c.body)) out.comments.push(plainComment(c, code));
        kids.push(read(c.replies, { post: from.post, comment: c.id }));
      }
      if (!listing.hasMore || (!deep && (at || !first))) break;
      if (full()) { if (from.comment) out.more.push(from); else out.failed.push({ post: from.post, why: 'big' }); break; }
      try { await lane(() => listing.get(at + 1)); } catch (e) {
        const why = explain(e, 'That conversation');
        if (why.status === 429) busy = why;
        if (first && !at && why.status === 502 && size > PAGE) { tree = PAGE; await read(open(from), from, true); return; }
        // One unreadable branch doesn't spoil the conversation.
        if (!at && !from.comment) out.failed.push({ post: from.post, why: why.message });
        else if (why.status === 429 && from.comment) out.more.push(from);
        break;
      }
      if (listing.children.length === at) break;
    }
    await Promise.all(kids);
  }

  await Promise.all(of.map(async ({ post, comment }) => {
    const from = { post: postId(post), ...(comment ? { comment: commentId(comment) } : {}) };
    // Not started yet, so nothing is lost by asking again.
    await lane(async () => {});
    if (full()) { out.more.push(from); return; }
    await read(open(from), from, true);
  }));
  if (busy && !out.comments.length) throw busy;
  return out;
}

/** Which of these names are subreddits anyone can read. */
async function places({ names }) {
  if (!Array.isArray(names)) throw new Refused(400, 'Which names?');
  const lane = lanes(LANES);
  const found = await Promise.all([...new Set(names)].filter((n) => /^\w{2,24}$/.test(n)).slice(0, 30).map((n) => lane(async () => {
    try {
      const s = await reddit.getSubredditInfoByName(n);
      if (!s?.name || s.isNsfw || s.isQuarantined || String(s.type ?? 'public').toLowerCase() === 'private') return null;
      return { name: s.name, members: Number(s.subscribersCount) || 0 };
    } catch { return null; }
  })));
  return { places: found.filter(Boolean) };
}

/** The post people press to open the app. */
async function openingPost() {
  return reddit.submitCustomPost({ title: 'Overheard: see what people say about something', entry: 'default', textFallback: { text: 'Open this post in the Reddit app or on reddit.com to use Overheard.' } });
}

const ROUTES = {
  '/api/find': find,
  '/api/posts': posts,
  '/api/replies': replies,
  '/api/places': places,
  '/internal/installed': async () => { await openingPost(); return {}; },
  '/internal/new-post': async () => { const post = await openingPost(); return { showToast: { text: 'Overheard is ready.', appearance: 'success' }, navigateTo: post.url }; },
};

async function body(req) {
  const parts = [];
  let size = 0;
  for await (const p of req) { size += p.length; if (size > 200000) throw new Refused(413, 'That request is too big.'); parts.push(p); }
  try { return JSON.parse(Buffer.concat(parts).toString() || '{}'); } catch { throw new Refused(400, 'That request couldn\'t be read.'); }
}

export async function handle(req, res) {
  let status = 200;
  let reply;
  try {
    const route = ROUTES[(req.url ?? '').split('?')[0]];
    if (!route || req.method !== 'POST') throw new Refused(404, 'There\'s nothing here.');
    reply = await route(await body(req));
  } catch (e) {
    const why = explain(e, 'That');
    if (!(e instanceof Refused)) console.error(e);
    status = why.status;
    reply = { error: why.message };
  }
  const text = JSON.stringify(reply);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' });
  res.end(text);
}

createServer(handle).listen(getServerPort());

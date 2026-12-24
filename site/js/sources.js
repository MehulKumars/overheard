// Where posts come from. Each source has:
//   run    an async generator that yields one reply at a time, so everything fetched before an error or a stop is kept
//   open   fetches the rest of one conversation, when someone opens it
//   link   the same search on the service's own site, for when the service can't be reached from here

/** An error whose message is meant for the person using the app. */
export class Plain extends Error { constructor(message, code = '') { super(message); this.code = code; } }

const sleep = (ms, signal) => new Promise((ok, no) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); no(signal.reason); }, { once: true });
});

const lastCall = new Map();

/** Fetch JSON politely: spaced out, retried when the server is busy, and explained when it fails. */
export async function get(url, { name, gap = 250, signal, say = () => {}, explain = {}, tries = 4 }) {
  const host = new URL(url).host;
  for (let attempt = 0; ; attempt++) {
    const wait = (lastCall.get(host) ?? 0) + gap - Date.now();
    lastCall.set(host, Date.now() + Math.max(0, wait));
    if (wait > 0) await sleep(wait, signal);
    let res;
    try { res = await fetch(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45000)]) : AbortSignal.timeout(45000), credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch (e) {
      if (signal?.aborted) throw signal.reason;
      if (attempt < Math.min(2, tries - 1) && navigator.onLine !== false) { say(`${name} didn't answer. Trying again…`); await sleep(2000 * (attempt + 1), signal); continue; }
      throw new Plain(navigator.onLine === false ? 'You\'re offline.' : `${name} isn't answering. It may be down, or blocked by your network or an extension.`);
    }
    if (res.ok) { try { return await res.json(); } catch { throw new Plain(`${name} sent something unreadable. Try again in a minute.`); } }
    const body = await res.json().catch(() => ({}));
    const reason = body?.error?.errors?.[0]?.reason ?? '';
    const detail = [body?.error_message, body?.error?.message, body?.error, body?.message].find((x) => typeof x === 'string') ?? '';
    const special = explain[res.status] ?? explain[reason];
    const limited = res.status === 429 || (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0');
    if (limited || [500, 502, 503, 504, 520, 522, 524].includes(res.status)) {
      const reset = Number(res.headers.get('retry-after')) || (Number(res.headers.get('x-ratelimit-reset')) || 0);
      const secs = Math.max(reset > 1e9 ? reset - Date.now() / 1000 : reset, 5 * 3 ** attempt);
      if (attempt < tries - 1 && secs <= 90) { say(`${name} asked us to slow down. Waiting ${Math.ceil(secs)} seconds…`); await sleep(secs * 1000, signal); continue; }
      throw new Plain(limited ? `${name}'s request limit is used up. Try again ${secs > 3600 ? 'later today' : `in about ${Math.max(1, Math.ceil(secs / 60))} minutes`}.` : `${name} is down right now${detail ? ` and says “${detail}”` : ` (error ${res.status})`}. Try again later.`);
    }
    throw new Plain(special ?? (detail ? `${name} said: ${detail}` : `${name} refused the request (error ${res.status}).`));
  }
}

const url = (base, params) => { const u = new URL(base); for (const [k, v] of Object.entries(params)) if (v != null && v !== '') u.searchParams.set(k, v); return u.href; };
const list = (s) => [...new Set(String(s ?? '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean))];
const epoch = (d) => (d ? Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000) : null);
const iso = (d) => (d ? `${d}T00:00:00Z` : null);
const glue = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** "Handshake AI or HAI" is two names for one thing. The engine splits the same way. */
export function names(s) {
  const out = [''];
  let quoted = false;
  for (const w of String(s ?? '').replace(/[“”]/g, '"').split(/\s+/).filter(Boolean)) {
    if (!quoted && (/^or$/i.test(w) || w === '|')) { out.push(''); continue; }
    if ((w.match(/"/g) ?? []).length % 2) quoted = !quoted;
    out.push(`${out.pop()} ${w.replace(/,+$/, '').replaceAll('"', '')}`.trim());
    if (!quoted && w.endsWith(',')) out.push('');
  }
  return [...new Set(out.filter(Boolean))].slice(0, 4);
}
const many = (s) => s.split(/\s+/).length;
/** Ways to write one name: the phrase itself and, for short names, HandshakeAI as one word. */
const spellings = (name) => [`"${name}"`, ...(many(name) > 1 && many(name) < 4 ? [glue(name)] : [])];
const ENOUGH = 15;
const about = (posts) => posts.filter((p) => p.match > 0);
/** The conversations worth fetching replies for up front. The rest are fetched when someone opens them. */
const busiest = (found, n) => about([...found.values()]).filter((p) => p.replies > 0).sort((a, b) => b.match - a.match || b.replies - a.replies).slice(0, n);

/** Run several fetches side by side and pass their results on as they come. `get` still spaces out the requests. */
async function* together(jobs, atOnce) {
  const waiting = [...jobs];
  const live = new Set();
  const step = (x, report) => { x.next = x.run.next(report).then((s) => ({ x, s })); x.next.catch(() => {}); };
  for (;;) {
    while (live.size < atOnce && waiting.length) { const x = { run: waiting.shift()() }; live.add(x); step(x); }
    if (!live.size) return;
    const { x, s } = await Promise.race([...live].map((l) => l.next));
    if (s.done) live.delete(x); else step(x, yield s.value);
  }
}
/** The same small job for many items, with a running count. */
async function* each(items, atOnce, what, work) {
  let n = 0;
  yield* together(items.map((item) => async function* one() { for await (const s of work(item)) yield { ...s, say: `${what}, ${Math.min(n + 1, items.length)} of ${items.length}`, done: ++n / items.length }; }), atOnce);
}

export const cleanSub = (s) => s.replace(/^https?:\/\/(www\.|old\.)?reddit\.com/i, '').replace(/^\/?r\//i, '').split('/')[0].replace(/[^\w]/g, '');

const ARCTIC = 'https://arctic-shift.photon-reddit.com/api';
const arctic = (path, params, x) => get(url(`${ARCTIC}/${path}`, params), { ...x, name: 'The Reddit archive', gap: x.gap ?? 450, explain: { 400: 'The Reddit archive couldn\'t run that search. Very busy subreddits don\'t support word searches: add a date range, or leave the words blank.', 422: 'That search took the archive too long. Add a date range or use fewer words.' } });

/** More than this and the archive's own download tool is the kinder way to get it. */
export const WHOLE_LIMIT = 100000;

/**
 * Everything in a subreddit: all its posts and all its comments, over any period.
 * Each comment says what it replied to, so whole conversations come back at any depth.
 * The newest page comes first. How far back it reaches says how busy the place is, and so
 * how many stretches of time to split the rest into, which are then read side by side.
 */
async function* wholeSubreddit(sub, c, x, limit = WHOLE_LIMIT) {
  const top = epoch(c.before) ?? Math.floor(Date.now() / 1000);
  const known = (await arctic('subreddits/search', { subreddit: sub, limit: 1 }, x)).data?.[0];
  if (!known) throw new Plain(`The archive doesn't have a subreddit called r/${sub}. Check the spelling.`);
  const floor = Math.max(epoch(c.after) ?? 0, Math.floor(Number(known.created_utc)) || 0) - 1;
  const posts = new Set();
  const wanted = new Set();
  const got = { posts: 0, comments: 0 };
  const kinds = [['posts/search', 'posts'], ...(c.replies ? [['comments/search', 'comments']] : [])];
  const span = Math.max(1, top - floor) * kinds.length;
  let covered = 0;
  async function* stretch(path, what, from, to, firstOnly) {
    let before = to;
    for (;;) {
      const reply = await arctic(path, { subreddit: sub, after: from, before, sort: 'desc', limit: 'auto' }, x);
      const rows = reply.data ?? [];
      if (!rows.length) { covered += before - from; return null; }
      got[what] += rows.length;
      for (const r of rows) { if (what === 'posts') posts.add(r.id); else if (r.link_id) wanted.add(String(r.link_id).replace(/^t3_/, '')); }
      const oldest = Math.max(from, Math.floor(Number(rows.at(-1).created_utc)));
      covered += before - oldest;
      yield { data: reply, say: `r/${sub}: ${got.posts.toLocaleString('en')} posts${c.replies ? ` and ${got.comments.toLocaleString('en')} replies` : ''}`, done: Math.min(1, covered / span) };
      if (got.posts + got.comments >= limit) throw new Plain(`Stopped at ${limit.toLocaleString('en')} posts and replies. Choose a shorter period to get the rest.`, 'limit');
      // Ask for the last second again, in case the page ended partway through it. Repeats are dropped on arrival.
      before = oldest + 1 < before ? oldest + 1 : before - 1;
      if (before <= from) return null;
      if (firstOnly) return { rest: before, pages: (before - from) / Math.max(1, to - before) };
    }
  }
  const later = [];
  yield* together(kinds.map(([path, what]) => async function* first() {
    const left = yield* stretch(path, what, floor, top, true);
    if (!left) return;
    // Every stretch ends with one empty page, so splitting too finely costs more requests than it saves.
    const n = Math.min(8, Math.max(1, Math.ceil(left.pages / 3)));
    const size = (left.rest - floor) / n;
    for (let i = 0; i < n; i++) later.push([path, what, Math.floor(left.rest - size * (i + 1)), i ? Math.ceil(left.rest - size * i) + 1 : left.rest]);
  }), 2);
  // Newest stretches of both kinds first, so what's on screen fills in from the top.
  yield* together(later.sort((a, b) => b[3] - a[3]).map(([path, what, from, to]) => () => stretch(path, what, Math.max(floor, from), to)), 4);
  // Recent comments often sit under older posts. Fetch those posts too, so no conversation is missing its start.
  const missing = [...wanted].filter((id) => !posts.has(id));
  const parts = Array.from({ length: Math.ceil(missing.length / 200) }, (_, i) => missing.slice(i * 200, i * 200 + 200));
  yield* each(parts, 3, `r/${sub}: older posts people replied to`, async function* older(ids) { yield { data: await arctic('posts/ids', { ids: ids.join(',') }, x) }; });
}

/** Ask the archive whether it's up before relying on it, at most once every five minutes. */
let archive = null;
export function archiveState() {
  if (!archive || Date.now() - archive.at > 3e5) archive = { at: Date.now(), done: REDDIT.check({ signal: AbortSignal.timeout(12000) }).then((r) => ({ up: true, ...r }), () => ({ up: false })) };
  return archive.done;
}

const seen = new Map();
/** First words that say nothing about the topic, so names starting with them are no use. */
const VAGUE = /^(best|good|great|what|when|where|which|does|with|from|that|this|make|making|free|cheap|cheapest|using|need|help|real|about|should|online|budget|like|learn|learning|most|more|other|high|small)$/;
/**
 * Subreddits for a search, best first. "handshake ai" finds r/joinhandshakeai.
 * The archive can only look names up by how they start, so this tries the ways communities name themselves.
 * `own` marks those named after the search itself.
 */
export async function findSubreddits(text, x = {}) {
  const found = new Map();
  for (const name of names(text)) {
    const words = name.split(/\s+/);
    const whole = glue(name);
    const first = glue(words[0]);
    if (whole.length < 3 || !/^\w+$/.test(whole)) continue;
    const base = words.length > 1 && words.length < 4 && first.length > 3 && !VAGUE.test(first) ? first : whole;
    const key = `${whole} ${base}`;
    if (!seen.has(key)) {
      const ask = (p) => arctic('subreddits/search', { subreddit_prefix: p, limit: 100, fields: 'display_name,subscribers,over18' }, { ...x, gap: 100, tries: 2 }).then((r) => r.data ?? []);
      const all = Promise.all([...new Set([whole, base, `join${base}`, `the${base}`, `ask${base}`])].map(ask)).then((r) => r.flat().filter((s) => s.display_name && !s.over18 && !/^u_/.test(s.display_name)));
      seen.set(key, all);
      all.catch(() => seen.delete(key));
    }
    for (const s of await seen.get(key)) {
      const n = glue(s.display_name);
      const own = n.includes(whole);
      const members = Number(s.subscribers) || 0;
      // Named exactly after it, then nearly, then the rest by size.
      const rank = (own ? 1e12 : 0) + (n === whole || n === `join${whole}` ? 1e11 : 0) + members;
      if (!(found.get(s.display_name)?.rank >= rank)) found.set(s.display_name, { name: s.display_name, members, own, rank });
    }
  }
  return [...found.values()].sort((a, b) => b.rank - a.rank).map(({ rank, ...s }) => s);
}
/** The ones to switch on without being asked. Tiny ones named after something else are easy to add by hand. */
export const obvious = (found) => found.filter((s) => s.own).slice(0, 3);

const REDDIT = {
  id: 'reddit', name: 'Reddit', about: 'Posts and comments, from the independent Arctic Shift archive.',
  link: (c) => REDDIT.links(c)[0].href,
  /** Where to read the same thing on Reddit itself: each chosen subreddit, or a search of everything. */
  links(c) {
    const looked = names(c.words);
    const subs = list(c.subs).map(cleanSub).filter(Boolean);
    if (!subs.length) return [{ text: 'Search on Reddit', href: url('https://www.reddit.com/search/', { q: looked.map((n) => `"${n}"`).join(' OR '), sort: 'new' }) }];
    return subs.slice(0, 4).map((s) => {
      const whole = !looked.length || looked.some((n) => glue(s).includes(glue(n)));
      return { text: `Open r/${s}`, href: url(`https://www.reddit.com/r/${s}/${whole ? 'new/' : 'search/'}`, whole ? {} : { q: c.words, restrict_sr: 1, sort: 'new' }) };
    });
  },
  async *run(c, x) {
    x.say('Checking the archive');
    if (!(await archiveState()).up) throw new Plain('Reddit posts are missing, because the archive this reads them from is down. Open this search once it\'s back and they\'ll be added.', 'down');
    let subs = list(c.subs).map(cleanSub).filter(Boolean);
    if (c.whole) { for (const sub of subs) yield* wholeSubreddit(sub, c, x); return; }
    const looked = names(c.words);
    if (!subs.length) {
      x.say('Finding subreddits');
      const found = await findSubreddits(c.words, x);
      x.found?.(found);
      subs = obvious(found).map((s) => s.name);
      if (!subs.length) subs = found.slice(0, 3).map((s) => s.name);
      x.used?.(subs);
      if (!subs.length) throw new Plain('No subreddit is named after this, and the archive can only search inside subreddits. Add one you know with “Change platforms or dates”.', 'setup');
    }
    // A subreddit named after the search is read whole: nobody there repeats the name in every post.
    const own = subs.filter((s) => looked.some((n) => glue(s).includes(glue(n))));
    const found = new Map();
    async function* mentions(sub, words) {
      for (const [path, key] of [['posts/search', 'query'], ...(c.replies ? [['comments/search', 'body']] : [])]) {
        let before = epoch(c.before);
        for (let got = 0; got < c.max;) {
          let reply;
          try { reply = await arctic(path, { subreddit: sub, [key]: key === 'body' && many(words) > 1 ? `"${words}"` : words, after: c.after, before, sort: 'desc', limit: Math.min(100, c.max - got) }, x); } catch (e) {
            // Searching inside comments is a bonus. Busy subreddits refuse it, and that shouldn't sink the rest.
            if (key === 'body' && e instanceof Plain) break;
            throw e;
          }
          const rows = reply.data ?? [];
          if (!rows.length) break;
          got += rows.length;
          const report = yield { data: reply, say: `r/${sub}: ${got} ${key === 'body' ? 'comments' : 'posts'}` };
          for (const p of report.posts) found.set(p.id, p);
          const oldest = Math.floor(Number(rows.at(-1).created_utc));
          if (rows.length < 100 || !oldest || oldest === before) break;
          before = oldest;
        }
      }
    }
    yield* together([
      ...own.map((s) => () => wholeSubreddit(s, c, x, 30000)),
      ...subs.filter((s) => !own.includes(s)).flatMap((s) => looked.map((n) => () => mentions(s, n))),
    ], 3);
    if (c.replies) yield* each(busiest(found, 100), 4, 'Reading replies', async function* tree(p) { yield { data: await arctic('comments/tree', { link_id: p.id.split('t3_').pop(), limit: 25000 }, x) }; });
  },
  async *open(id, x) {
    const post = id.split('t3_')[1];
    if (!post) return;
    yield { data: await arctic('posts/ids', { ids: post }, { ...x, tries: 2 }) };
    yield { data: await arctic('comments/tree', { link_id: post, limit: 25000 }, { ...x, tries: 2 }) };
  },
  /** Fill in saved posts and comments from an account export, which only lists their ids. */
  async *lookup(ids, x) {
    for (const [prefix, path] of [['t3_', 'posts/ids'], ['t1_', 'comments/ids']]) {
      const mine = ids.filter((i) => i.startsWith(prefix));
      for (let i = 0; i < mine.length; i += 200) yield { data: await arctic(path, { ids: mine.slice(i, i + 200).join(',') }, x), say: `Looking up ${Math.min(i + 200, mine.length)} of ${mine.length} saved items`, done: Math.min(1, (i + 200) / mine.length) };
    }
  },
  async check(o) {
    const r = await arctic('posts/search', { subreddit: 'AskReddit', limit: 1, sort: 'desc' }, { ...o, tries: 1 });
    const t = Number(r.data?.[0]?.created_utc) * 1000;
    if (!t) throw new Plain('Answering, but returned nothing.');
    const days = Math.floor((Date.now() - t) / 864e5);
    return { ok: days < 3, days, text: days < 1 ? 'Working and up to date.' : `Working, but its newest post is ${days} ${days === 1 ? 'day' : 'days'} old.` };
  },
};

const BSKY = 'https://api.bsky.app/xrpc';
const BLUESKY = {
  id: 'bluesky', name: 'Bluesky', about: 'Public posts and replies, always current.',
  link: (c) => url('https://bsky.app/search', { q: names(c.words).map((n) => `"${n}"`)[0] }),
  async *run(c, x) {
    const o = { ...x, name: 'Bluesky', gap: 250, explain: { 403: 'Bluesky isn\'t answering searches from here right now.' } };
    const found = new Map();
    for (const name of names(c.words)) {
      let hits = 0;
      for (const q of [...spellings(name), ...(many(name) > 1 ? [name] : [])]) {
        // Loose words only when the name itself found little.
        if (q === name && hits >= ENOUGH) break;
        // Bluesky shows visitors the newest 100 for each search. Going further needs an account.
        const r = await get(url(`${BSKY}/app.bsky.feed.searchPosts`, { q, sort: 'latest', since: iso(c.after), until: iso(c.before), limit: 100 }), o);
        if (!r.posts?.length) continue;
        const report = yield { data: r, say: `${found.size + r.posts.length} posts` };
        for (const p of report.posts) { found.set(p.id, p); if (p.match > 1) hits++; }
      }
    }
    if (!c.replies) return;
    yield* each(busiest(found, 40), 6, 'Reading replies', (p) => BLUESKY.open(p.id, o));
  },
  async *open(id, x) {
    const [did, key] = id.slice(5).split('/');
    yield { data: await get(url(`${BSKY}/app.bsky.feed.getPostThread`, { uri: `at://${did}/app.bsky.feed.post/${key}`, depth: 50, parentHeight: 0 }), { ...x, name: 'Bluesky', gap: 80, tries: 2 }) };
  },
  async check(o) { const r = await get(`${BSKY}/app.bsky.feed.searchPosts?q=hello&limit=1`, { ...o, tries: 1, name: 'Bluesky' }); return { ok: !!r.posts?.length, text: 'Working and up to date.' }; },
};

const APPLE = 'https://itunes.apple.com';
const APPSTORE = {
  id: 'appstore', name: 'App Store', about: 'The newest reviews of an app with this name, from Apple\'s public feed.',
  async *run(c, x) {
    const o = { ...x, name: 'The App Store', gap: 400 };
    const here = (navigator.language.split('-')[1] ?? '').toLowerCase();
    const places = [...new Set(['us', ...(/^[a-z]{2}$/.test(here) ? [here] : [])])];
    const chosen = new Map();
    for (const name of names(c.words)) {
      const want = glue(name);
      if (want.length < 4) continue;
      const first = name.split(/\s+/)[0];
      for (const term of [name, ...(many(name) > 1 && first.length > 4 ? [first] : [])]) {
        const r = await get(url(`${APPLE}/search`, { term, entity: 'software', country: 'us', limit: 25 }), o);
        for (const a of r.results ?? []) {
          // "Handshake: Jobs & Careers" is Handshake. It fits a search for "handshake ai", but not one for "shake".
          const short = glue(a.trackName.split(/[:|(–—]| - /)[0]);
          const fits = short === want || (short.startsWith(want) && a.trackName.toLowerCase().startsWith(name.toLowerCase())) || (many(name) > 1 && short === glue(first) && short.length > 4 && a.userRatingCount > 500);
          if (fits && a.userRatingCount > 0) chosen.set(a.trackId, a);
        }
        if (chosen.size) break;
      }
    }
    const apps = [...chosen.values()].sort((a, b) => b.userRatingCount - a.userRatingCount).slice(0, 2);
    for (const a of apps) {
      const entries = [];
      for (const cc of places) for (let page = 1; page <= (cc === 'us' ? 4 : 2); page++) {
        x.say(`Reading reviews of ${a.trackName}`);
        const r = await get(`${APPLE}/${cc}/rss/customerreviews/page=${page}/id=${a.trackId}/sortby=mostrecent/json`, o).catch((e) => { if (page > 1 || cc !== 'us') return {}; throw e; });
        const rows = [r.feed?.entry ?? []].flat().filter((e) => e['im:rating']);
        const fresh = rows.filter((e) => !c.after || Date.parse(e.updated.label) >= Date.parse(c.after));
        entries.push(...fresh);
        if (rows.length < 50 || fresh.length < rows.length) break;
      }
      if (entries.length) yield { data: { appstore: { id: a.trackId, name: a.trackName, url: a.trackViewUrl?.split('?')[0] }, entries }, say: `${entries.length} reviews of ${a.trackName}` };
    }
  },
  async check(o) { const r = await get(`${APPLE}/search?term=notes&entity=software&limit=1&country=us`, { ...o, tries: 1, name: 'The App Store' }); return { ok: !!r.results?.length, text: 'Working and up to date.' }; },
};

const HN = 'https://hn.algolia.com/api/v1';
const HACKER = {
  id: 'hackernews', name: 'Hacker News', about: 'Stories and comments since 2007, always current.',
  link: (c) => url('https://hn.algolia.com/', { q: names(c.words)[0], sort: 'byDate' }),
  async *run(c, x) {
    const o = { ...x, name: 'Hacker News', gap: 200 };
    const range = [c.after && `created_at_i>=${epoch(c.after)}`, c.before && `created_at_i<${epoch(c.before)}`].filter(Boolean).join(',');
    // Left alone, this service forgives typos and unfinished words, so "HAI" would also find every "AI".
    const strict = { typoTolerance: 'false', queryType: 'prefixNone', advancedSyntax: 'true', tags: '(story,comment)', numericFilters: range, hitsPerPage: 100 };
    const found = new Map();
    for (const name of names(c.words)) {
      let hits = 0;
      for (const query of [...spellings(name), ...(many(name) > 1 ? [name] : [])]) {
        if (query === name && hits >= ENOUGH) break;
        for (let page = 0, got = 0; got < (query === name ? 100 : c.max); page++) {
          const r = await get(url(`${HN}/${query === name ? 'search' : 'search_by_date'}`, { query, page, ...strict }), o);
          if (!r.hits?.length) break;
          got += r.hits.length;
          if (query !== name) hits += r.hits.length;
          const report = yield { data: r, say: `${found.size + r.hits.length} items` };
          for (const p of report.posts) found.set(p.id, p);
          if (page + 1 >= r.nbPages) break;
        }
      }
    }
    if (!c.replies) return;
    yield* each(busiest(found, 25), 5, 'Reading replies', (p) => HACKER.open(p.id, o));
  },
  async *open(id, x) { yield { data: await get(`${HN}/items/${id.slice(3)}`, { ...x, name: 'Hacker News', gap: 100, tries: 2 }) }; },
  async check(o) { const r = await get(`${HN}/search_by_date?tags=story&hitsPerPage=1`, { ...o, tries: 1, name: 'Hacker News' }); return { ok: !!r.hits?.length, text: 'Working and up to date.' }; },
};

const SE = 'https://api.stackexchange.com/2.3';
export const SE_SITES = ['stackoverflow', 'superuser', 'askubuntu', 'serverfault', 'softwarerecs', 'softwareengineering', 'ux', 'webapps', 'gamedev', 'blender', 'unix', 'apple', 'android', 'security', 'dba', 'datascience', 'ai', 'money', 'workplace', 'academia', 'travel', 'cooking', 'diy', 'photo', 'music', 'fitness', 'parenting', 'expatriates', 'startups', 'pm'];
const askStack = async (path, params, x) => { const r = await get(url(`${SE}/${path}`, { filter: 'withbody', pagesize: 100, order: 'desc', ...params }), { ...x, name: 'Stack Exchange', gap: 200 }); if (r.backoff) { x.say?.(`Stack Exchange asked us to wait ${r.backoff} seconds`); await sleep(r.backoff * 1000, x.signal); } return r; };
const STACK = {
  id: 'stackexchange', name: 'Stack Exchange', about: 'Questions and answers from Stack Overflow and its sister sites. 300 requests a day.',
  link: (c) => url('https://stackexchange.com/search', { q: names(c.words)[0] }),
  async *run(c, x) {
    const site = (c.site || 'stackoverflow').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.stackexchange\.com$|\.com$/, '');
    const ids = [];
    for (const q of names(c.words)) {
      for (let page = 1; ids.length < c.max; page++) {
        const r = await askStack('search/advanced', { site, q, sort: 'relevance', page, fromdate: epoch(c.after), todate: epoch(c.before) }, x);
        if (!r.items?.length) break;
        const report = yield { data: r, hint: { site }, say: `${page * 100 - 100 + r.items.length} questions` };
        const fits = new Set(about(report.posts).map((p) => p.id.split('/q')[1]));
        ids.push(...r.items.filter((i) => i.answer_count > 0 && fits.has(String(i.question_id))).map((i) => i.question_id));
        if (!r.has_more || page * 100 >= c.max) break;
      }
    }
    if (c.replies) for (let i = 0; i < ids.length; i += 50) for (let page = 1; page <= 3; page++) {
      const r = await askStack(`questions/${ids.slice(i, i + 50).join(';')}/answers`, { site, sort: 'votes', page }, x);
      yield { data: r, hint: { site }, say: 'Reading answers', done: Math.min(1, (i + 50) / ids.length) };
      if (!r.has_more) break;
    }
  },
  async *open(id, x) {
    const [, site, q] = /^se:(.+)\/q(\d+)$/.exec(id) ?? [];
    if (q) yield { data: await askStack(`questions/${q}/answers`, { site, sort: 'votes' }, { ...x, tries: 2 }), hint: { site } };
  },
  async check(o) { const r = await get(`${SE}/info?site=stackoverflow`, { ...o, tries: 1, name: 'Stack Exchange' }); return { ok: true, text: `Working. ${r.quota_remaining} of ${r.quota_max} requests left today.` }; },
};

export const LEMMY_SITES = ['lemmy.world', 'lemmy.ml', 'programming.dev', 'sh.itjust.works', 'lemmy.ca', 'feddit.org', 'lemmy.dbzer0.com'];
const LEMMY = {
  id: 'lemmy', name: 'Lemmy', about: 'Open communities similar to Reddit, always current.',
  link: (c) => url(`https://${LEMMY_SITES.includes(c.site) ? c.site : LEMMY_SITES[0]}/search`, { q: names(c.words)[0], sort: 'New' }),
  async *run(c, x) {
    const site = LEMMY_SITES.includes(c.site) ? c.site : LEMMY_SITES[0];
    const api = `https://${site}/api/v3`;
    const o = { ...x, name: site, gap: 400, explain: { 400: `${site} doesn't know that community. Check the spelling, for example technology@lemmy.world.`, 404: `${site} doesn't know that community. Check the spelling, for example technology@lemmy.world.` } };
    const after = epoch(c.after);
    const before = epoch(c.before);
    // Lemmy can't filter by date, so that happens here.
    const time = (row) => Date.parse((row.comment ?? row.post).published) / 1000;
    const inside = (row) => !(after && time(row) < after) && !(before && time(row) >= before);
    if (c.whole) {
      const community = (c.community ?? '').trim().replace(/^!/, '');
      let total = 0;
      for (const [path, key] of [['post/list', 'posts'], ...(c.replies ? [['comment/list', 'comments']] : [])]) {
        for (let page = 1; total < WHOLE_LIMIT; page++) {
          const r = await get(url(`${api}/${path}`, { community_name: community, sort: 'New', type_: 'All', limit: 50, page }), o);
          const rows = r[key] ?? [];
          const keep = rows.filter(inside);
          total += keep.length;
          if (keep.length) yield { data: { [key]: keep }, hint: { site }, say: `${community}: ${total.toLocaleString('en')} so far, reading ${key}` };
          if (rows.length < 50 || (after && time(rows.at(-1)) < after)) break;
        }
      }
      return;
    }
    const found = new Map();
    yield* together(names(c.words).flatMap((q) => ['Posts', 'Comments'].map((type_) => async function* look() {
      for (let page = 1; page <= 4; page++) {
        const r = await get(url(`${api}/search`, { q, type_, sort: 'New', listing_type: 'All', limit: 50, page }), o);
        const rows = [...(r.posts ?? []), ...(r.comments ?? [])];
        if (!rows.length) break;
        const report = yield { data: { posts: (r.posts ?? []).filter(inside), comments: (r.comments ?? []).filter(inside) }, hint: { site }, say: `${type_}, page ${page}` };
        for (const p of report.posts) found.set(p.id, p);
        if (rows.length < 50 || (after && time(rows.at(-1)) < after)) break;
      }
    })), 2);
    if (!c.replies) return;
    yield* each(busiest(found, 40), 3, 'Reading replies', (p) => LEMMY.open(p.id, o, true));
  },
  async *open(id, x, known) {
    const [, site, post] = /^lemmy:([^/]+)\/p(\d+)$/.exec(id) ?? [];
    if (!LEMMY_SITES.includes(site)) return;
    const o = { ...x, name: site, gap: 300, tries: 2 };
    if (!known) { const r = await get(`https://${site}/api/v3/post?id=${post}`, o); yield { data: { posts: [r.post_view] }, hint: { site } }; }
    yield { data: await get(url(`https://${site}/api/v3/comment/list`, { post_id: post, sort: 'Top', limit: 50, max_depth: 8, type_: 'All' }), o), hint: { site } };
  },
  async check(o) { const r = await get('https://lemmy.world/api/v3/post/list?limit=1&sort=New', { ...o, tries: 1, name: 'lemmy.world' }); return { ok: !!r.posts?.length, text: 'Working and up to date.' }; },
};

const GH = 'https://api.github.com';
const GITHUB = {
  id: 'github', name: 'GitHub', about: 'Bug reports and feature requests. About 10 searches a minute.',
  link: (c) => url('https://github.com/search', { q: `"${names(c.words)[0] ?? ''}"`, type: 'issues', s: 'created' }),
  async *run(c, x) {
    const repo = c.repo?.trim().replace(/^https?:\/\/github\.com\//, '').split('/').slice(0, 2).join('/');
    if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Plain('Write the repository as owner/name, for example obsidianmd/obsidian-releases.', 'setup');
    const o = { ...x, name: 'GitHub', gap: 700, explain: { 422: 'GitHub couldn\'t find that repository, or didn\'t understand the search.' } };
    const found = new Map();
    for (const name of names(c.words)) for (let page = 1; page * 100 <= Math.max(100, c.max); page++) {
      const q = [repo ? name : `"${name}"`, 'is:issue', repo && `repo:${repo}`, (c.after || c.before) && `created:${c.after || '*'}..${c.before || '*'}`].filter(Boolean).join(' ');
      const r = await get(url(`${GH}/search/issues`, { q, sort: 'created', order: 'desc', per_page: 100, page }), o);
      if (!r.items?.length) break;
      const report = yield { data: { items: r.items }, say: `${found.size + r.items.length} issues` };
      for (const p of report.posts) found.set(p.id, p);
      if (r.items.length < 100) break;
    }
    if (!c.replies) return;
    // Without a login GitHub allows 60 of these an hour.
    yield* each(busiest(found, 15), 3, 'Reading replies', (p) => GITHUB.open(p.id, o));
  },
  async *open(id, x) { yield { data: await get(`${GH}/repos/${id.slice(3)}/comments?per_page=100`, { ...x, name: 'GitHub', gap: 250, tries: 2 }) }; },
  async check(o) { const r = await get(`${GH}/rate_limit`, { ...o, tries: 1, name: 'GitHub' }); return { ok: r.resources.core.remaining > 0, text: `Working. ${r.resources.core.remaining} of ${r.resources.core.limit} requests left this hour.` }; },
};

const YT = 'https://www.googleapis.com/youtube/v3';
export const videoIds = (s) => [...new Set([...String(s ?? '').matchAll(/(?:v=|youtu\.be\/|shorts\/|live\/|embed\/)([\w-]{11})/g)].map((m) => m[1]))];
const YOUTUBE = {
  id: 'youtube', name: 'YouTube', about: 'Videos and their comments, through YouTube\'s official API with your own free key.',
  link: (c) => url('https://www.youtube.com/results', { search_query: names(c.words)[0], sp: 'CAI=' }),
  async *run(c, x) {
    if (!x.key) throw new Plain('YouTube needs your free key before it can be searched.', 'key');
    const bad = 'YouTube didn\'t accept that key. Check that you copied all of it and that "YouTube Data API v3" is enabled for it.';
    const o = { ...x, name: 'YouTube', gap: 120, explain: { quotaExceeded: 'Your YouTube key has used its free quota for today. It resets at midnight Pacific time.', keyInvalid: bad, badRequest: bad, accessNotConfigured: 'This key\'s project doesn\'t have "YouTube Data API v3" turned on. Enable it in Google Cloud, wait a minute, and try again.' } };
    let ids = videoIds(c.videos);
    if (c.videos?.trim() && !ids.length) throw new Plain('None of those look like YouTube video links.', 'setup');
    const pasted = ids.length > 0;
    if (!pasted) {
      const r = await get(url(`${YT}/search`, { part: 'snippet', type: 'video', q: names(c.words).map((n) => (many(n) < 4 ? `"${n}"` : n)).join('|'), publishedAfter: iso(c.after), publishedBefore: iso(c.before), maxResults: 25, key: x.key }), o);
      ids = (r.items ?? []).map((i) => i.id.videoId).filter(Boolean);
      if (!ids.length) return;
    }
    const titles = {};
    let read = [];
    for (let i = 0; i < ids.length; i += 50) {
      const r = await get(url(`${YT}/videos`, { part: 'snippet,statistics', id: ids.slice(i, i + 50).join(','), key: x.key }), o);
      for (const v of r.items ?? []) titles[v.id] = v.snippet;
      const report = yield { data: r, say: `${ids.length} videos` };
      read.push(...(pasted ? report.posts : about(report.posts)).filter((p) => p.replies > 0).map((p) => p.id.slice(3)));
    }
    if (!c.replies) read = [];
    yield* together(read.map((id) => async function* comments() {
      let page = '';
      for (let got = 0; got < c.max;) {
        let r;
        try { r = await get(url(`${YT}/commentThreads`, { part: 'snippet,replies', videoId: id, maxResults: 100, order: 'relevance', textFormat: 'plainText', pageToken: page, key: x.key }), { ...o, explain: { ...o.explain, commentsDisabled: 'off', videoNotFound: 'off' } }); } catch (e) { if (e.message === 'off') break; throw e; }
        if (!r.items?.length) break;
        got += r.items.length;
        yield { data: r, hint: { title: titles[id]?.title ?? '', site: titles[id]?.channelTitle ?? '' }, say: 'Reading comments' };
        page = r.nextPageToken;
        if (!page) break;
      }
    }), 5);
  },
  async *open(id, x) {
    if (x.key) yield { data: await get(url(`${YT}/commentThreads`, { part: 'snippet,replies', videoId: id.slice(3), maxResults: 100, order: 'relevance', textFormat: 'plainText', key: x.key }), { ...x, name: 'YouTube', tries: 2 }) };
  },
  async check(o) { if (!o.key) return { ok: null, text: 'Needs your key.' }; await get(url(`${YT}/videos`, { part: 'id', id: 'dQw4w9WgXcQ', key: o.key }), { ...o, tries: 1, name: 'YouTube' }); return { ok: true, text: 'Working with your key.' }; },
};

export const LIVE = [REDDIT, YOUTUBE, BLUESKY, HACKER, APPSTORE, LEMMY, STACK, GITHUB];
export const byId = Object.fromEntries(LIVE.map((s) => [s.id, s]));
/** Which source can fetch more of a conversation, from the start of its id. */
export const byPrefix = { reddit: REDDIT, bsky: BLUESKY, hn: HACKER, se: STACK, lemmy: LEMMY, gh: GITHUB, yt: YOUTUBE };

/** A short name for a run, shown when something needs explaining. */
export function describe(id, c) {
  if (c.whole) return id === 'lemmy' ? c.community : list(c.subs).map((s) => `r/${cleanSub(s)}`).join(', ');
  return byId[id].name;
}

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

export const cleanSub = (s) => s.replace(/^https?:\/\/(www\.|old\.)?reddit\.com/i, '').replace(/^\/?r\//i, '').split('/')[0].replace(/[^\w]/g, '');

const ARCTIC = 'https://arctic-shift.photon-reddit.com/api';
const arctic = (path, params, x) => get(url(`${ARCTIC}/${path}`, params), { ...x, name: 'The Reddit archive', gap: 600, explain: { 400: 'The Reddit archive couldn\'t run that search. Very busy subreddits don\'t support word searches: add a date range, or leave the words blank.', 422: 'That search took the archive too long. Add a date range or use fewer words.' } });

/** More than this and the archive's own download tool is the kinder way to get it. */
export const WHOLE_LIMIT = 100000;

/**
 * Everything in a subreddit: all its posts, then all its comments, newest first.
 * Each comment says what it replied to, so whole conversations come back at any depth.
 */
async function* wholeSubreddit(sub, c, x) {
  const top = epoch(c.before) ?? Math.floor(Date.now() / 1000);
  const about = (await arctic('subreddits/search', { subreddit: sub, limit: 1 }, x)).data?.[0];
  if (!about) throw new Plain(`The archive doesn't have a subreddit called r/${sub}. Check the spelling.`);
  const floor = epoch(c.after) ?? Number(about.created_utc) ?? null;
  const posts = new Set();
  const wanted = new Set();
  let total = 0;
  for (const [path, what, from, to] of [['posts/search', 'posts', 0, c.replies ? 0.25 : 1], ...(c.replies ? [['comments/search', 'comments', 0.25, 1]] : [])]) {
    let before = top;
    let got = 0;
    for (;;) {
      const reply = await arctic(path, { subreddit: sub, after: c.after, before, sort: 'desc', limit: 'auto' }, x);
      const rows = reply.data ?? [];
      if (!rows.length) break;
      got += rows.length;
      total += rows.length;
      for (const r of rows) { if (what === 'posts') posts.add(r.id); else if (r.link_id) wanted.add(String(r.link_id).replace(/^t3_/, '')); }
      const oldest = Math.floor(Number(rows.at(-1).created_utc));
      const far = floor && top > floor ? Math.min(1, Math.max(0, (top - oldest) / (top - floor))) : null;
      yield { data: reply, say: `r/${sub}: ${got.toLocaleString('en')} ${what}, back to ${new Date(oldest * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`, done: far == null ? null : from + (to - from) * far };
      if (total >= WHOLE_LIMIT) throw new Plain(`That's ${WHOLE_LIMIT.toLocaleString('en')} posts and comments, which is as much as this fetches at once. Choose a shorter period, or use the archive's download tool and open its file here.`);
      // Ask for the last second again, in case the page ended partway through it. Repeats are dropped on arrival.
      before = oldest + 1 < before ? oldest + 1 : before - 1;
    }
  }
  // Recent comments often sit under older posts. Fetch those posts too, so no conversation is missing its start.
  const missing = [...wanted].filter((id) => !posts.has(id));
  for (let i = 0; i < missing.length; i += 200) yield { data: await arctic('posts/ids', { ids: missing.slice(i, i + 200).join(',') }, x), say: `r/${sub}: fetching ${missing.length} older posts people replied to`, done: Math.min(1, (i + 200) / missing.length) };
}

/** Ask the archive whether it's up before relying on it, at most once every five minutes. */
let archive = null;
export function archiveState() {
  if (!archive || Date.now() - archive.at > 3e5) archive = { at: Date.now(), done: REDDIT.check({ signal: AbortSignal.timeout(12000) }).then((r) => ({ up: true, ...r }), () => ({ up: false })) };
  return archive.done;
}

/** Subreddits whose name fits the search. "handshake ai" finds r/joinhandshakeai. */
async function communities(name, x) {
  const whole = glue(name);
  const first = glue(name.split(/\s+/)[0]);
  const starts = [...new Set([whole, `join${whole}`, `the${whole}`, `ask${whole}`, name.split(/\s+/).join('_').replace(/[^\w]/g, ''), ...(first.length > 4 ? [first] : [])])].filter((p) => p.length > 2 && /^\w+$/.test(p));
  const found = new Map();
  for (const p of starts) for (const r of (await arctic('subreddits/search', { subreddit_prefix: p, limit: 25 }, x)).data ?? []) if (!r.over18) found.set(r.display_name, Number(r.subscribers) || 0);
  const all = [...found].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  return { own: all.filter((n) => glue(n).includes(whole)).slice(0, 4), near: all.filter((n) => !glue(n).includes(whole)).slice(0, 4) };
}

const REDDIT = {
  id: 'reddit', name: 'Reddit', about: 'Posts and comments, from the independent Arctic Shift archive.',
  link: (c) => (list(c.subs).length ? url(`https://www.reddit.com/r/${cleanSub(list(c.subs)[0])}/${names(c.words).length ? 'search/' : 'new/'}`, names(c.words).length ? { q: c.words, restrict_sr: 1, sort: 'new' } : {}) : url('https://www.reddit.com/search/', { q: names(c.words).map((n) => `"${n}"`).join(' OR '), sort: 'new' })),
  async *run(c, x) {
    x.say('Checking the archive');
    if (!(await archiveState()).up) throw new Plain('Reddit posts are missing, because the archive this reads them from isn\'t answering.', 'down');
    const subs = list(c.subs).map(cleanSub).filter(Boolean);
    if (c.whole) { for (const sub of subs) yield* wholeSubreddit(sub, c, x); return; }
    // [subreddit, words]. A subreddit named after the search is read whole: nobody there repeats the name in every post.
    const jobs = subs.flatMap((s) => names(c.words).map((n) => [s, glue(s).includes(glue(n)) ? '' : n]));
    if (!subs.length) for (const n of names(c.words)) {
      x.say('Finding subreddits');
      const { own, near } = await communities(n, x);
      jobs.push(...own.map((s) => [s, '']), ...near.map((s) => [s, n]));
    }
    if (!jobs.length) throw new Plain('No subreddit has a name like that, and the archive can only search inside subreddits. Add one under Options.', 'setup');
    const found = new Map();
    for (const [sub, words] of jobs) {
      for (const [path, key] of [['posts/search', 'query'], ...(c.replies && words ? [['comments/search', 'body']] : [])]) {
        let before = epoch(c.before);
        for (let got = 0; got < c.max;) {
          let reply;
          try { reply = await arctic(path, { subreddit: sub, [key]: words && (key === 'body' && many(words) > 1 ? `"${words}"` : words), after: c.after, before, sort: 'desc', limit: Math.min(100, c.max - got) }, x); } catch (e) {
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
    if (!c.replies) return;
    const top = busiest(found, 100);
    for (const [i, p] of top.entries()) yield { data: await arctic('comments/tree', { link_id: p.id.split('t3_').pop(), limit: 25000 }, x), say: `Reading replies, ${i + 1} of ${top.length}`, done: (i + 1) / top.length };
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
  async suggest(prefix, signal) {
    const r = await arctic('subreddits/search', { subreddit_prefix: prefix, limit: 8 }, { signal, tries: 1 });
    return (r.data ?? []).filter((s) => !s.over18).map((s) => ({ value: s.display_name, note: s.subscribers ? `${Intl.NumberFormat('en', { notation: 'compact' }).format(s.subscribers)} members` : '' }));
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
        let cursor = '';
        for (let got = 0; got < c.max;) {
          let r;
          try { r = await get(url(`${BSKY}/app.bsky.feed.searchPosts`, { q, sort: 'latest', since: iso(c.after), until: iso(c.before), limit: 100, cursor }), cursor ? { ...o, tries: 1 } : o); } catch (e) {
            // Later pages sometimes need an account. What the first one found still counts.
            if (cursor && e instanceof Plain) break;
            throw e;
          }
          if (!r.posts?.length) break;
          got += r.posts.length;
          const report = yield { data: r, say: `${found.size + r.posts.length} posts` };
          for (const p of report.posts) { found.set(p.id, p); if (p.match > 1) hits++; }
          cursor = r.cursor;
          if (!cursor || q === name) break;
        }
      }
    }
    if (!c.replies) return;
    const top = busiest(found, 40);
    for (const [i, p] of top.entries()) for await (const step of BLUESKY.open(p.id, o)) yield { ...step, say: `Reading replies, ${i + 1} of ${top.length}`, done: (i + 1) / top.length };
  },
  async *open(id, x) {
    const [did, key] = id.slice(5).split('/');
    yield { data: await get(url(`${BSKY}/app.bsky.feed.getPostThread`, { uri: `at://${did}/app.bsky.feed.post/${key}`, depth: 50, parentHeight: 0 }), { ...x, name: 'Bluesky', gap: 150, tries: 2 }) };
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
    const top = busiest(found, 25);
    for (const [i, p] of top.entries()) yield { data: await get(`${HN}/items/${p.id.slice(3)}`, o), say: `Reading replies, ${i + 1} of ${top.length}`, done: (i + 1) / top.length };
  },
  async *open(id, x) { yield { data: await get(`${HN}/items/${id.slice(3)}`, { ...x, name: 'Hacker News', tries: 2 }) }; },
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
    for (const q of names(c.words)) for (const type_ of ['Posts', 'Comments']) {
      for (let page = 1; page <= 4; page++) {
        const r = await get(url(`${api}/search`, { q, type_, sort: 'New', listing_type: 'All', limit: 50, page }), o);
        const rows = [...(r.posts ?? []), ...(r.comments ?? [])];
        if (!rows.length) break;
        const report = yield { data: { posts: (r.posts ?? []).filter(inside), comments: (r.comments ?? []).filter(inside) }, hint: { site }, say: `${type_}, page ${page}` };
        for (const p of report.posts) found.set(p.id, p);
        if (rows.length < 50 || (after && time(rows.at(-1)) < after)) break;
      }
    }
    if (!c.replies) return;
    const top = busiest(found, 40);
    for (const [i, p] of top.entries()) for await (const step of LEMMY.open(p.id, o, true)) yield { ...step, say: `Reading replies, ${i + 1} of ${top.length}`, done: (i + 1) / top.length };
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
    const top = busiest(found, 15);
    for (const [i, p] of top.entries()) yield { data: await get(`${GH}/repos/${p.id.slice(3)}/comments?per_page=100`, { ...o, gap: 300 }), say: `Reading replies, ${i + 1} of ${top.length}`, done: (i + 1) / top.length };
  },
  async *open(id, x) { yield { data: await get(`${GH}/repos/${id.slice(3)}/comments?per_page=100`, { ...x, name: 'GitHub', tries: 2 }) }; },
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
    for (const [i, id] of read.entries()) {
      let page = '';
      for (let got = 0; got < c.max;) {
        let r;
        try { r = await get(url(`${YT}/commentThreads`, { part: 'snippet,replies', videoId: id, maxResults: 100, order: 'relevance', textFormat: 'plainText', pageToken: page, key: x.key }), { ...o, explain: { ...o.explain, commentsDisabled: 'off', videoNotFound: 'off' } }); } catch (e) { if (e.message === 'off') break; throw e; }
        if (!r.items?.length) break;
        got += r.items.length;
        yield { data: r, hint: { title: titles[id]?.title ?? '', site: titles[id]?.channelTitle ?? '' }, say: `Reading comments, video ${i + 1} of ${read.length}`, done: (i + 1) / read.length };
        page = r.nextPageToken;
        if (!page) break;
      }
    }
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

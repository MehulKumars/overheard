// Where live collections come from. Each source is an async generator that yields one reply
// at a time, so everything fetched before an error or a cancel is kept.

/** An error whose message is meant for the person using the app. */
export class Plain extends Error {}

const sleep = (ms, signal) => new Promise((ok, no) => {
  const t = setTimeout(ok, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); no(signal.reason); }, { once: true });
});

const lastCall = new Map();

/** Fetch JSON politely: spaced out, retried when the server is busy, and explained when it fails. */
export async function get(url, { name, gap = 250, signal, say = () => {}, explain = {}, tries = 4, instead = '' }) {
  const host = new URL(url).host;
  for (let attempt = 0; ; attempt++) {
    const wait = (lastCall.get(host) ?? 0) + gap - Date.now();
    lastCall.set(host, Date.now() + Math.max(0, wait));
    if (wait > 0) await sleep(wait, signal);
    let res;
    try { res = await fetch(url, { signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45000)]) : AbortSignal.timeout(45000), credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch (e) {
      if (signal?.aborted) throw signal.reason;
      if (attempt < Math.min(2, tries - 1) && navigator.onLine !== false) { say(`${name} didn't answer. Trying again…`); await sleep(2000 * (attempt + 1), signal); continue; }
      throw new Plain(navigator.onLine === false ? 'You\'re offline.' : `${name} isn't answering. It may be down, or blocked by your network or an extension.${instead}`);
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
      throw new Plain(limited ? `${name}'s request limit is used up. Try again ${secs > 3600 ? 'later today' : `in about ${Math.max(1, Math.ceil(secs / 60))} minutes`}.` : `${name} is down right now${detail ? ` and says “${detail}”` : ` (error ${res.status})`}. Try again later.${instead}`);
    }
    throw new Plain(special ?? (detail ? `${name} said: ${detail}` : `${name} refused the request (error ${res.status}).`));
  }
}

const url = (base, params) => { const u = new URL(base); for (const [k, v] of Object.entries(params)) if (v != null && v !== '') u.searchParams.set(k, v); return u.href; };
const list = (s) => [...new Set(String(s ?? '').split(/[\s,]+/).map((x) => x.trim()).filter(Boolean))];
/** "a OR b" becomes separate searches, since most of these services only understand "all of these words". */
const either = (s) => { const p = String(s ?? '').split(/\s+OR\s+/).map((x) => x.trim()).filter(Boolean); return p.length ? p.slice(0, 5) : ['']; };
const epoch = (d) => (d ? Math.floor(Date.parse(`${d}T00:00:00Z`) / 1000) : null);

export const cleanSub = (s) => s.replace(/^https?:\/\/(www\.|old\.)?reddit\.com/i, '').replace(/^\/?r\//i, '').split('/')[0].replace(/[^\w]/g, '');

const ARCTIC = 'https://arctic-shift.photon-reddit.com/api';
const arctic = (path, params, x) => get(url(`${ARCTIC}/${path}`, params), { ...x, name: 'The Reddit archive', gap: 600, instead: x.tries ? '' : ' Meanwhile you can still add your Reddit export, saved threads or archive files below.', explain: { 400: 'The Reddit archive couldn\'t run that search. Very busy subreddits don\'t support word searches: add a date range, or leave the words blank.', 422: 'That search took the archive too long. Add a date range or use fewer words.' } });

const REDDIT = {
  id: 'reddit', name: 'Reddit archive', about: 'Past posts and comments, from the independent Arctic Shift archive. No login.',
  fields: [
    { k: 'subs', label: 'Subreddits', hint: 'Separate several with commas', placeholder: 'ObsidianMD, NoteTaking', required: true, suggest: true },
    { k: 'after', label: 'From', type: 'date' }, { k: 'before', label: 'Until', type: 'date' },
    { k: 'max', label: 'Posts per subreddit', type: 'select', options: [[100, '100'], [300, '300'], [1000, '1,000'], [3000, '3,000']], value: 300 },
    { k: 'threads', label: 'Read comments on', type: 'select', options: [[0, 'no threads'], [10, 'the 10 most discussed'], [30, 'the 30 most discussed'], [100, 'the 100 most discussed']], value: 30 },
    { k: 'inside', label: 'Also search inside comments (slower)', type: 'check', value: false },
  ],
  async *run(c, x) {
    const subs = list(c.subs).map(cleanSub).filter(Boolean);
    if (!subs.length) throw new Plain('Add at least one subreddit. The archive can only search inside subreddits you name.');
    const found = new Map();
    for (const sub of subs) {
      for (const words of either(c.words)) {
        for (const [path, key] of [['posts/search', 'query'], ...(c.inside && words ? [['comments/search', 'body']] : [])]) {
          let before = epoch(c.before);
          let got = 0;
          while (got < c.max) {
            const reply = await arctic(path, { subreddit: sub, [key]: words, after: c.after, before, sort: 'desc', limit: Math.min(100, c.max - got) }, x);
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
    }
    const top = [...found.values()].sort((a, b) => b.replies - a.replies).slice(0, c.threads);
    for (const [i, p] of top.entries()) {
      const link = p.id.split('t3_').pop();
      yield { data: await arctic('comments/tree', { link_id: link, limit: 9999 }, x), say: `Reading comments, thread ${i + 1} of ${top.length}`, done: (i + 1) / top.length };
    }
  },
  /** Fill in saved posts and comments from an account export, which only lists their ids. */
  async *lookup(ids, x) {
    for (const [prefix, path] of [['t3_', 'posts/ids'], ['t1_', 'comments/ids']]) {
      const mine = ids.filter((i) => i.startsWith(prefix));
      for (let i = 0; i < mine.length; i += 200) yield { data: await arctic(path, { ids: mine.slice(i, i + 200).join(',') }, x), say: `Looking up ${Math.min(i + 200, mine.length)} of ${mine.length} saved items`, done: Math.min(1, (i + 200) / mine.length) };
    }
  },
  async suggest(prefix, signal) {
    const r = await arctic('subreddits/search', { subreddit_prefix: prefix, limit: 8 }, { signal });
    return (r.data ?? []).filter((s) => !s.over18).map((s) => ({ value: s.display_name, note: s.subscribers ? `${Intl.NumberFormat('en', { notation: 'compact' }).format(s.subscribers)} members` : '' }));
  },
  async check(o) { const x = { ...o, tries: 1 };
    const r = await arctic('posts/search', { subreddit: 'AskReddit', limit: 1, sort: 'desc' }, x);
    const t = Number(r.data?.[0]?.created_utc) * 1000;
    if (!t) return { ok: false, text: 'Answering, but returned nothing.' };
    const days = Math.floor((Date.now() - t) / 864e5);
    return { ok: days < 3, text: days < 1 ? 'Working and up to date.' : `Working. Its newest post is ${days} ${days === 1 ? 'day' : 'days'} old.` };
  },
};

const HN = 'https://hn.algolia.com/api/v1';
const HACKER = {
  id: 'hackernews', name: 'Hacker News', about: 'Stories and comments since 2007. No login, always current.',
  fields: [
    { k: 'after', label: 'From', type: 'date' }, { k: 'before', label: 'Until', type: 'date' },
    { k: 'what', label: 'Look in', type: 'select', options: [['', 'stories and comments'], ['story', 'stories'], ['comment', 'comments']], value: '' },
    { k: 'order', label: 'Prefer', type: 'select', options: [['search', 'best matches'], ['search_by_date', 'newest']], value: 'search' },
    { k: 'max', label: 'Items', type: 'select', options: [[100, '100'], [300, '300'], [1000, '1,000']], value: 300 },
    { k: 'threads', label: 'Read comments on', type: 'select', options: [[0, 'no threads'], [5, 'the 5 most discussed'], [20, 'the 20 most discussed']], value: 5 },
  ],
  async *run(c, x) {
    if (!c.words?.trim()) throw new Plain('Hacker News needs words to search for.');
    const o = { ...x, name: 'Hacker News', gap: 200 };
    const range = [c.after && `created_at_i>=${epoch(c.after)}`, c.before && `created_at_i<${epoch(c.before)}`].filter(Boolean).join(',');
    const found = new Map();
    for (const words of either(c.words)) {
      let got = 0;
      for (let page = 0; got < c.max; page++) {
        const r = await get(url(`${HN}/${c.order}`, { query: words, tags: c.what || '(story,comment)', numericFilters: range, hitsPerPage: 100, page }), o);
        if (!r.hits?.length) break;
        got += r.hits.length;
        const report = yield { data: r, say: `${got} items` };
        for (const p of report.posts) found.set(p.id, p);
        if (page + 1 >= r.nbPages) break;
      }
    }
    const top = [...found.values()].sort((a, b) => b.replies - a.replies).slice(0, c.threads);
    for (const [i, p] of top.entries()) yield { data: await get(`${HN}/items/${p.id.slice(3)}`, o), say: `Reading comments, thread ${i + 1} of ${top.length}`, done: (i + 1) / top.length };
  },
  async check(o) { const x = { ...o, tries: 1 }; const r = await get(`${HN}/search_by_date?tags=story&hitsPerPage=1`, { ...x, name: 'Hacker News' }); return { ok: !!r.hits?.length, text: 'Working and up to date.' }; },
};

const SE = 'https://api.stackexchange.com/2.3';
export const SE_SITES = ['stackoverflow', 'superuser', 'askubuntu', 'serverfault', 'softwarerecs', 'softwareengineering', 'ux', 'webapps', 'gamedev', 'blender', 'unix', 'apple', 'android', 'security', 'dba', 'datascience', 'ai', 'money', 'workplace', 'academia', 'travel', 'cooking', 'diy', 'photo', 'music', 'fitness', 'parenting', 'expatriates', 'startups', 'pm'];
const STACK = {
  id: 'stackexchange', name: 'Stack Exchange', about: 'Questions and answers from Stack Overflow and its sister sites. No login, 300 requests a day.',
  fields: [
    { k: 'site', label: 'Site', placeholder: 'superuser', value: 'stackoverflow', options: SE_SITES, required: true },
    { k: 'after', label: 'From', type: 'date' }, { k: 'before', label: 'Until', type: 'date' },
    { k: 'max', label: 'Questions', type: 'select', options: [[50, '50'], [100, '100'], [300, '300']], value: 100 },
    { k: 'answers', label: 'Include answers', type: 'check', value: true },
  ],
  async *run(c, x) {
    if (!c.words?.trim()) throw new Plain('Stack Exchange needs words to search for.');
    const site = (c.site || 'stackoverflow').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.stackexchange\.com$|\.com$/, '');
    const o = { ...x, name: 'Stack Exchange', gap: 200 };
    const ask = async (path, params) => { const r = await get(url(`${SE}/${path}`, { site, filter: 'withbody', pagesize: 100, order: 'desc', ...params }), o); if (r.backoff) { x.say(`Stack Exchange asked us to wait ${r.backoff} seconds…`); await sleep(r.backoff * 1000, x.signal); } return r; };
    const ids = [];
    for (const words of either(c.words)) {
      for (let page = 1; ids.length < c.max; page++) {
        const r = await ask('search/advanced', { q: words, sort: 'relevance', page, pagesize: Math.min(100, c.max), fromdate: epoch(c.after), todate: epoch(c.before) });
        if (!r.items?.length) break;
        ids.push(...r.items.filter((q) => q.answer_count > 0).map((q) => q.question_id));
        yield { data: r, hint: { site }, say: `Page ${page} of questions` };
        if (!r.has_more || page * 100 >= c.max) break;
      }
    }
    if (c.answers) for (let i = 0; i < ids.length; i += 50) for (let page = 1; page <= 3; page++) {
      const r = await ask(`questions/${ids.slice(i, i + 50).join(';')}/answers`, { sort: 'votes', page });
      yield { data: r, hint: { site }, say: 'Reading answers', done: Math.min(1, (i + 50) / ids.length) };
      if (!r.has_more) break;
    }
  },
  async check(o) { const x = { ...o, tries: 1 }; const r = await get(`${SE}/info?site=stackoverflow`, { ...x, name: 'Stack Exchange' }); return { ok: true, text: `Working. ${r.quota_remaining} of ${r.quota_max} requests left today.` }; },
};

export const LEMMY_SITES = ['lemmy.world', 'lemmy.ml', 'programming.dev', 'sh.itjust.works', 'lemmy.ca', 'feddit.org', 'lemmy.dbzer0.com'];
const LEMMY = {
  id: 'lemmy', name: 'Lemmy', about: 'Open, federated communities similar to Reddit. No login, always current.',
  fields: [
    { k: 'site', label: 'Server', type: 'select', options: LEMMY_SITES.map((s) => [s, s]), value: 'lemmy.world' },
    { k: 'community', label: 'Community', placeholder: 'any', hint: 'For example technology@lemmy.world' },
    { k: 'order', label: 'Prefer', type: 'select', options: [['TopAll', 'highest voted'], ['New', 'newest']], value: 'TopAll' },
    { k: 'max', label: 'Items', type: 'select', options: [[100, '100'], [300, '300'], [1000, '1,000']], value: 300 },
    { k: 'threads', label: 'Read comments on', type: 'select', options: [[0, 'no threads'], [10, 'the 10 most discussed'], [30, 'the 30 most discussed']], value: 10 },
  ],
  async *run(c, x) {
    if (!c.words?.trim()) throw new Plain('Lemmy needs words to search for.');
    const site = LEMMY_SITES.includes(c.site) ? c.site : LEMMY_SITES[0];
    const api = `https://${site}/api/v3`;
    const o = { ...x, name: site, gap: 400, explain: { 404: `${site} doesn't know that community. Check the spelling, for example technology@lemmy.world.` } };
    const found = [];
    for (const words of either(c.words)) for (const type_ of ['Posts', 'Comments']) {
      for (let page = 1; page * 50 <= Math.max(50, c.max / 2); page++) {
        const r = await get(url(`${api}/search`, { q: words, type_, sort: c.order, listing_type: 'All', limit: 50, page, community_name: c.community?.replace(/^!/, '') }), o);
        const rows = [...(r.posts ?? []), ...(r.comments ?? [])];
        if (!rows.length) break;
        found.push(...(r.posts ?? []));
        yield { data: { posts: r.posts, comments: r.comments }, hint: { site }, say: `${type_}, page ${page}` };
        if (rows.length < 50) break;
      }
    }
    const top = found.filter((p) => p.counts?.comments > 0).sort((a, b) => b.counts.comments - a.counts.comments).slice(0, c.threads);
    for (const [i, p] of top.entries()) yield { data: await get(url(`${api}/comment/list`, { post_id: p.post.id, sort: 'Top', limit: 50, max_depth: 8, type_: 'All' }), o), hint: { site }, say: `Reading comments, thread ${i + 1} of ${top.length}`, done: (i + 1) / top.length };
  },
  async check(o) { const x = { ...o, tries: 1 }; const r = await get('https://lemmy.world/api/v3/post/list?limit=1&sort=New', { ...x, name: 'lemmy.world' }); return { ok: !!r.posts?.length, text: 'Working and up to date.' }; },
};

const GH = 'https://api.github.com';
const GITHUB = {
  id: 'github', name: 'GitHub issues', about: 'Bug reports and feature requests. No login, about 10 searches a minute.',
  fields: [
    { k: 'repo', label: 'Repository', placeholder: 'any', hint: 'owner/name, or leave blank' },
    { k: 'after', label: 'From', type: 'date' }, { k: 'before', label: 'Until', type: 'date' },
    { k: 'order', label: 'Prefer', type: 'select', options: [['reactions', 'most reactions'], ['comments', 'most discussed'], ['created', 'newest']], value: 'reactions' },
    { k: 'max', label: 'Issues', type: 'select', options: [[100, '100'], [300, '300'], [1000, '1,000']], value: 100 },
    { k: 'threads', label: 'Read comments on', type: 'select', options: [[0, 'no issues'], [10, 'the 10 most discussed'], [30, 'the 30 most discussed']], value: 10 },
  ],
  async *run(c, x) {
    const repo = c.repo?.trim().replace(/^https?:\/\/github\.com\//, '').split('/').slice(0, 2).join('/');
    if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Plain('Write the repository as owner/name, for example obsidianmd/obsidian-releases.');
    if (!c.words?.trim() && !repo) throw new Plain('GitHub needs words to search for, or a repository.');
    const o = { ...x, name: 'GitHub', gap: 700, explain: { 422: 'GitHub couldn\'t find that repository, or didn\'t understand the search.' } };
    const found = [];
    for (const words of either(c.words)) for (let page = 1; page * 100 <= c.max; page++) {
      const q = [words, 'is:issue', repo && `repo:${repo}`, (c.after || c.before) && `created:${c.after || '*'}..${c.before || '*'}`].filter(Boolean).join(' ');
      const r = await get(url(`${GH}/search/issues`, { q, sort: c.order, order: 'desc', per_page: 100, page }), o);
      if (!r.items?.length) break;
      found.push(...r.items);
      yield { data: { items: r.items }, say: `${found.length} issues` };
      if (r.items.length < 100) break;
    }
    const top = found.filter((i) => i.comments > 0).sort((a, b) => b.comments - a.comments).slice(0, c.threads);
    for (const [i, p] of top.entries()) yield { data: await get(`${p.comments_url}?per_page=100`, { ...o, gap: 300 }), say: `Reading comments, issue ${i + 1} of ${top.length}`, done: (i + 1) / top.length };
  },
  async check(o) { const x = { ...o, tries: 1 }; const r = await get(`${GH}/rate_limit`, { ...x, name: 'GitHub' }); return { ok: r.resources.core.remaining > 0, text: `Working. ${r.resources.core.remaining} of ${r.resources.core.limit} requests left this hour.` }; },
};

const YT = 'https://www.googleapis.com/youtube/v3';
export const videoIds = (s) => [...new Set([...String(s ?? '').matchAll(/(?:v=|youtu\.be\/|shorts\/|live\/|embed\/)([\w-]{11})/g)].map((m) => m[1]))];
const YOUTUBE = {
  id: 'youtube', name: 'YouTube comments', about: 'Comments through YouTube\'s official API, with your own free key.', needsKey: true,
  fields: [
    { k: 'videos', label: 'Video links', type: 'area', placeholder: 'https://www.youtube.com/watch?v=…', hint: 'Leave blank to search for videos using the words above' },
    { k: 'count', label: 'Videos when searching', type: 'select', options: [[5, '5'], [10, '10'], [25, '25']], value: 10 },
    { k: 'max', label: 'Comments per video', type: 'select', options: [[100, '100'], [300, '300'], [1000, '1,000']], value: 100 },
  ],
  async *run(c, x) {
    if (!x.key) throw new Plain('Add your YouTube API key first.');
    const bad = 'YouTube didn\'t accept that API key. Check that you copied all of it and that "YouTube Data API v3" is enabled for it.';
    const o = { ...x, name: 'YouTube', gap: 120, explain: { quotaExceeded: 'Your YouTube key has used its free quota for today. It resets at midnight Pacific time.', keyInvalid: bad, badRequest: bad, accessNotConfigured: 'This key\'s project doesn\'t have "YouTube Data API v3" turned on. Enable it in Google Cloud, wait a minute, and try again.' } };
    let ids = videoIds(c.videos);
    if (c.videos?.trim() && !ids.length) throw new Plain('None of those look like YouTube video links.');
    if (!ids.length) {
      if (!c.words?.trim()) throw new Plain('Paste video links, or type words to search for.');
      const r = await get(url(`${YT}/search`, { part: 'snippet', type: 'video', q: either(c.words).join('|'), maxResults: c.count, key: x.key }), o);
      ids = (r.items ?? []).map((i) => i.id.videoId).filter(Boolean);
      if (!ids.length) return;
    }
    const titles = {};
    for (let i = 0; i < ids.length; i += 50) {
      const r = await get(url(`${YT}/videos`, { part: 'snippet,statistics', id: ids.slice(i, i + 50).join(','), key: x.key }), o);
      for (const v of r.items ?? []) titles[v.id] = v.snippet;
      yield { data: r, say: `${ids.length} videos` };
    }
    for (const [i, id] of ids.entries()) {
      let page = '';
      for (let got = 0; got < c.max;) {
        let r;
        try { r = await get(url(`${YT}/commentThreads`, { part: 'snippet,replies', videoId: id, maxResults: 100, order: 'relevance', textFormat: 'plainText', pageToken: page, key: x.key }), { ...o, explain: { ...o.explain, commentsDisabled: 'off', videoNotFound: 'off' } }); } catch (e) { if (e.message === 'off') break; throw e; }
        if (!r.items?.length) break;
        got += r.items.length;
        yield { data: r, hint: { title: titles[id]?.title ?? '', site: titles[id]?.channelTitle ?? '' }, say: `Reading comments, video ${i + 1} of ${ids.length}`, done: (i + 1) / ids.length };
        page = r.nextPageToken;
        if (!page) break;
      }
    }
  },
  async check(o) { const x = { ...o, tries: 1 }; if (!x.key) return { ok: null, text: 'Needs your API key.' }; await get(url(`${YT}/videos`, { part: 'id', id: 'dQw4w9WgXcQ', key: x.key }), { ...x, name: 'YouTube' }); return { ok: true, text: 'Working with your key.' }; },
};

export const LIVE = [REDDIT, HACKER, STACK, LEMMY, GITHUB, YOUTUBE];
export const byId = Object.fromEntries(LIVE.map((s) => [s.id, s]));

/** A short name for a run, shown in the list of collections. */
export function describe(id, c) {
  const where = { reddit: list(c.subs).map((s) => `r/${cleanSub(s)}`).join(', '), stackexchange: c.site, lemmy: c.community || c.site, github: c.repo }[id];
  const what = id === 'youtube' && c.videos?.trim() ? `${videoIds(c.videos).length} videos` : c.words?.trim() ? `“${c.words.trim()}”` : '';
  return [byId[id].name, [where, what].filter(Boolean).join(' ')].filter(Boolean).join(': ');
}

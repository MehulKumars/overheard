// Where posts come from inside Reddit: Reddit itself, live, through this app's own server (server.mjs).
import { Plain, sleep, url, list, epoch, glue, names, many, spellings, about, busiest, together, cleanSub, VAGUE, obvious } from '../../site/js/common.js';
export { Plain, names, cleanSub, obvious };

/** Ask our server, and wait and try again when Reddit is busy. */
async function ask(path, question, { signal, say = () => {}, salt, tries = 4 }) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(`/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...question, salt }), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(40000)]) : AbortSignal.timeout(40000) });
    } catch (e) {
      if (signal?.aborted) throw signal.reason;
      if (attempt < Math.min(2, tries - 1)) { await sleep(1500 * (attempt + 1), signal); continue; }
      throw new Plain(navigator.onLine === false ? 'You\'re offline.' : 'Reddit isn\'t answering. Try again in a minute.');
    }
    const reply = await res.json().catch(() => null);
    if (res.ok && reply) return reply;
    const slow = res.status === 429;
    if ((slow || res.status >= 500 || !reply) && attempt < tries - 1) {
      const secs = (slow ? 5 : 2) * 2 ** attempt;
      if (slow) say(`Reddit asked us to slow down. Waiting ${secs} seconds…`);
      await sleep(secs * 1000, signal);
      continue;
    }
    throw new Plain(reply?.error ?? `Reddit couldn't answer (error ${res.status}). Try again in a minute.`, String(res.status));
  }
}

/** Turn the pages of one of Reddit's lists. Some lists start again from the top after the last page, so watch for that. */
async function* turning(path, question, most, x) {
  const met = new Set();
  let after;
  for (let i = 0; i < most; i++) {
    const r = await ask(path, { ...question, after }, x);
    if (r.posts.some((p) => met.has(p.id))) return;
    for (const p of r.posts) met.add(p.id);
    yield r;
    if (!r.next) return;
    after = r.next;
  }
}

/** The shortest of Reddit's own periods that covers the dates asked for. The exact dates are applied afterwards. */
const period = (from) => { const days = from ? (Date.now() / 1000 - from) / 86400 : Infinity; return days < 1 ? 'day' : days < 7 ? 'week' : days < 30 ? 'month' : days < 365 ? 'year' : 'all'; };
const between = (c) => { const from = epoch(c.after); const to = epoch(c.before); return { from, to, inside: (p) => !(from && p.created_utc < from) && !(to && p.created_utc >= to) }; };

/** Things to do that turn up while other work is still going on. */
function inbox() {
  const waiting = [];
  let wake = [];
  let closed = false;
  const stir = () => { const all = wake; wake = []; for (const w of all) w(); };
  return {
    add(...x) { waiting.push(...x); stir(); },
    close() { closed = true; stir(); },
    async take(some) {
      while (!waiting.length && !closed) await new Promise((ok) => { wake.push(ok); });
      return waiting.length ? some(waiting) : null;
    },
  };
}

/** Enough posts to fill one request: a few busy ones or many quiet ones. */
const handful = (waiting) => {
  const out = [];
  for (let n = 0; waiting.length && out.length < 12 && (!out.length || n + waiting[0].n <= 400);) { const p = waiting.shift(); n += p.n; out.push(p); }
  return out;
};

/** Read the comments under posts as `todo` fills up, several requests side by side. */
function* readers(todo, deep, x, tally) {
  for (let i = 0; i < 3; i++) yield async function* reader() {
    for (let batch; (batch = await todo.take(handful));) {
      let of = batch.map(({ post, comment }) => ({ post, comment }));
      for (let round = 0; of.length && round < 12; round++) {
        let r;
        try { r = await ask('replies', { of, deep }, x); } catch (e) {
          if (!(e instanceof Plain) || e.code === '429') throw e;
          tally.failed += of.length;
          break;
        }
        tally.failed += r.failed.filter((f) => f.why !== 'big').length;
        tally.comments += r.comments.length;
        if (r.comments.length) yield { data: r.comments, say: tally.say(), done: tally.done() };
        of = r.more.slice(0, 40);
        // More than one request's worth was left over. Someone with a free hand can take it.
        if (r.more.length > 40) todo.add(...r.more.slice(40).map((m) => ({ ...m, n: 20 })));
      }
      tally.read += batch.length;
      yield { data: [], say: tally.say(), done: tally.done() };
    }
  };
}

const missed = (tally, x) => { if (tally.failed) x.note?.(`The replies to ${tally.failed === 1 ? 'one post' : `${n(tally.failed)} posts`} couldn't be read.`); };
const n = (x) => x.toLocaleString('en');
/** Reddit lists a subreddit's newest thousand posts and no further. */
const LISTED = 900;

/**
 * Every post in a subreddit over a period, and every reply under them.
 * Newest posts come first. When Reddit's list ends before the period does, the most voted and
 * most argued-over posts from the rest of it are added, which is as much as Reddit gives anyone.
 */
async function* wholeSubreddit(sub, c, x) {
  const { from, inside } = between(c);
  const seen = new Set();
  const todo = inbox();
  let listing = true;
  const tally = {
    posts: 0, comments: 0, read: 0, asked: 0, failed: 0,
    say: () => `r/${sub}: ${n(tally.posts)} posts${c.replies ? ` and ${n(tally.comments)} replies` : ''}`,
    done: () => (listing ? Math.min(0.3, tally.posts / 1500) : tally.asked ? 0.3 + 0.7 * (tally.read / tally.asked) : null),
  };
  const take = (r) => {
    const fresh = r.posts.filter((p) => inside(p) && !seen.has(p.id));
    for (const p of fresh) seen.add(p.id);
    tally.posts += fresh.length;
    const talked = c.replies ? fresh.filter((p) => p.num_comments > 0) : [];
    tally.asked += talked.length;
    todo.add(...talked.map((p) => ({ post: p.id, n: p.num_comments })));
    return { data: fresh, say: tally.say(), done: tally.done() };
  };
  async function* pages(question, enough = () => false) {
    let last = null;
    let all = 0;
    for await (const r of turning('posts', { sub, ...question }, 12, x)) {
      all += r.posts.length;
      last = r.oldest ?? last;
      yield take(r);
      if (enough(r)) break;
    }
    return { all, last };
  }
  async function* gather() {
    try {
      const { all, last } = yield* pages({}, (r) => from && r.oldest < from);
      if (all >= LISTED && !(from && last < from)) {
        const time = period(from);
        yield* together(['top', 'controversial'].map((order) => () => pages({ order, time })), 2);
        x.note?.(`Reddit only lists a subreddit's newest 1,000 posts. For r/${sub} that goes back to ${new Date(last * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}. Before that, only its most voted posts are here.`);
      }
    } finally { listing = false; todo.close(); }
  }
  yield* together([gather, ...(c.replies ? readers(todo, true, x, tally) : [])], 4);
  missed(tally, x);
}

const seen = new Map();
/** Does this text really contain the name? Short initials have to match as they're written. */
const says = (name) => {
  if (/^[A-Z0-9]{2,5}$/.test(name)) { const r = new RegExp(`(^|[^\\p{L}\\p{N}])${name}($|[^\\p{L}\\p{N}])`, 'u'); return (t) => r.test(t); }
  const want = glue(name);
  return (t) => glue(t).includes(want);
};

/** The ways communities name themselves after something. */
const around = (w) => [w, `join${w}`, `the${w}`, `ask${w}`, `${w}app`, `${w}hq`, `${w}users`];
/** r/joinhandshakeai is named after Handshake AI. r/Thailand isn't named after HAI. */
const namedAfter = (sub, name) => { const g = glue(sub); const w = glue(name); return w.length > 4 ? g.includes(w) : w.length > 2 && around(w).includes(g); };

/**
 * Subreddits for a search, best first: the ones named after it, then the ones where people talk about it.
 * `own` marks those named after the search itself.
 */
export async function findSubreddits(text, x = {}) {
  const looked = names(text);
  const key = looked.join('|');
  if (!seen.has(key)) {
    const work = (async () => {
      const guesses = new Set();
      for (const name of looked) {
        const words = name.split(/\s+/);
        const whole = glue(name);
        const first = glue(words[0]);
        if (whole.length < 3 || !/^\w+$/.test(whole)) continue;
        const base = words.length > 1 && words.length < 4 && first.length > 3 && !VAGUE.test(first) ? first : whole;
        for (const b of new Set([whole, base])) for (const g of around(b)) guesses.add(g.slice(0, 21));
      }
      const [named, ...talk] = await Promise.all([
        ask('places', { names: [...guesses] }, { ...x, tries: 2 }).then((r) => r.places).catch(() => []),
        ...looked.map((name) => ask('find', { q: `"${name}"`, sort: 'relevance', time: 'year' }, { ...x, tries: 2 }).then((r) => r.posts.filter((p) => says(name)(`${p.title} ${p.selftext}`)))),
      ]);
      const hits = new Map();
      for (const p of talk.flat()) if (!/^u_/.test(p.subreddit)) hits.set(p.subreddit, (hits.get(p.subreddit) ?? 0) + 1);
      const top = [...hits].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([s]) => s);
      const known = new Map(named.map((s) => [s.name.toLowerCase(), s]));
      const rest = top.filter((s) => !known.has(s.toLowerCase()));
      for (const s of rest.length ? (await ask('places', { names: rest }, { ...x, tries: 2 }).catch(() => ({ places: [] }))).places : []) known.set(s.name.toLowerCase(), s);
      return [...known.values()].map((s) => {
        const g = glue(s.name);
        return { name: s.name, members: s.members, own: looked.some((q) => namedAfter(s.name, q)), hits: hits.get(s.name) ?? 0, exact: looked.some((q) => g === glue(q) || g === `join${glue(q)}`) };
      // A name that merely looks right but where nobody mentions it is a coincidence.
      }).filter((s) => s.own || s.hits).sort((a, b) => b.own - a.own || b.exact - a.exact || b.hits - a.hits || b.members - a.members);
    })();
    seen.set(key, work);
    work.catch(() => seen.delete(key));
  }
  return seen.get(key);
}

const REDDIT = {
  id: 'reddit', name: 'Reddit', about: 'Live posts and comments.',
  link: (c) => REDDIT.links(c)[0].href,
  links(c) {
    const looked = names(c.words);
    const subs = list(c.subs).map(cleanSub).filter(Boolean);
    if (c.whole || (!c.all && subs.length)) return subs.slice(0, 4).map((s) => ({ text: `Open r/${s}`, href: `https://www.reddit.com/r/${s}/` }));
    return [{ text: 'Search on Reddit', href: url('https://www.reddit.com/search/', { q: looked.map((q) => `"${q}"`).join(' OR '), sort: 'new' }) }];
  },
  async *run(c, x) {
    let subs = list(c.subs).map(cleanSub).filter(Boolean);
    const trouble = [];
    let fine = c.whole || c.all === false ? 0 : 1;
    /** One place that can't be read doesn't stop the others. */
    const kindly = (job) => async function* tried() { try { yield* job(); fine++; } catch (e) { if (!(e instanceof Plain) || !['400', '403', '404'].includes(e.code)) throw e; trouble.push(e); } };
    const ending = () => { if (trouble.length && !fine) throw trouble[0]; if (trouble.length) x.note?.([...new Set(trouble.map((t) => t.message))].join(' ')); };
    if (c.whole) { yield* together(subs.map((s) => kindly(() => wholeSubreddit(s, c, x))), 1); ending(); return; }
    const looked = names(c.words);
    if (c.auto) {
      x.say('Finding subreddits');
      // Suggestions are a help, not the search. Carry on without them if they fail.
      const all = await findSubreddits(c.words, x).catch((e) => { if (!(e instanceof Plain)) throw e; return []; });
      x.found?.(all);
      subs = [...new Set([...subs, ...obvious(all).map((s) => s.name)])];
      x.used?.(subs);
    }
    const { from, inside } = between(c);
    const time = period(from);
    // A subreddit named after the search is read whole: nobody there repeats the name in every post.
    const own = subs.filter((s) => looked.some((q) => namedAfter(s, q)));
    const found = new Map();
    let first = 0;
    const note = (r) => { for (const p of r?.posts ?? []) found.set(p.id, p); };
    async function* look(q, sort, pages, sub) {
      for await (const r of turning('find', { q, sort, time, sub }, pages, x)) {
        const rows = r.posts.filter(inside);
        first += rows.length;
        if (rows.length) note(yield { data: rows, say: `${n(found.size || first)} posts` });
        if (sort === 'new' && from && r.oldest < from) break;
      }
    }
    async function* newest(sub) {
      for await (const r of turning('posts', { sub }, 12, x)) {
        const rows = r.posts.filter(inside);
        if (rows.length) note(yield { data: rows, say: `r/${sub}: ${n(rows.length)} posts` });
        if (from && r.oldest < from) break;
      }
    }
    // Reddit gives at most 250 results for any one search, so the same thing is asked in different orders.
    const everywhere = (sub) => looked.flatMap((name) => [
      () => look(`"${name}"`, 'new', 3, sub),
      () => look(`"${name}"`, 'relevance', sub ? 1 : 3, sub),
      ...(sub ? [] : [() => look(`"${name}"`, 'comments', 2)]),
      ...(sub ? [] : spellings(name).slice(1).map((glued) => () => look(glued, 'new', 1))),
    ]);
    yield* together([
      ...own.map((s) => kindly(() => newest(s))),
      ...(c.all === false ? [] : everywhere()),
      ...subs.filter((s) => !own.includes(s)).flatMap((s) => everywhere(s).map(kindly)),
    ], 5);
    // Nobody wrote the exact words. Look for them loosely, so there's something to go on.
    if (!about([...found.values()]).length && c.all !== false) yield* together(looked.filter((q) => many(q) > 1).map((q) => () => look(q, 'relevance', 1)), 2);
    ending();
    if (!c.replies) return;
    const chosen = busiest(found, 200);
    if (!chosen.length) return;
    const todo = inbox();
    todo.add(...chosen.map((p) => ({ post: p.id.split(':').pop(), n: p.replies })));
    todo.close();
    const tally = { read: 0, comments: 0, failed: 0, say: () => `Reading replies, ${n(tally.comments)} so far`, done: () => tally.read / chosen.length };
    yield* together([...readers(todo, false, x, tally)], 3);
    missed(tally, x);
  },
  /** Everything under one post, when someone opens it. */
  async *open(id, x) {
    let of = [{ post: id.split(':').pop() }];
    for (let round = 0; of.length && round < 12; round++) {
      const r = await ask('replies', { of, deep: true }, { ...x, tries: 2 });
      if (r.comments.length) yield { data: r.comments };
      else if (r.failed.length) throw new Plain(r.failed[0].why);
      of = r.more.slice(0, 40);
    }
  },
  async check(o) { const r = await ask('posts', { sub: 'AskReddit' }, { ...o, tries: 1 }); return { ok: r.posts.length > 0, text: 'Working and up to date.' }; },
};

export const archiveState = async () => ({ up: true, days: 0 });
export const LIVE = [REDDIT];
export const byId = { reddit: REDDIT };
export const byPrefix = { reddit: REDDIT };
export const SE_SITES = [];
export const LEMMY_SITES = [];
export const videoIds = () => [];

/** A short name for a run, shown when something needs explaining. */
export const describe = (id, c) => (c.whole || (c.all === false && c.subs) ? list(c.subs).map((s) => `r/${cleanSub(s)}`).join(', ') : 'Reddit');

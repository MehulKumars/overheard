// An imitation of Reddit for tests. It answers at the level of Reddit's own messages, so Reddit's real library runs
// on top of it: the same paging, the same "load more" markers, the same limits. Everything in it is invented.

const DAY = 86400;
const now = Math.floor(Date.now() / 1000);
let seed = 7;
const roll = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const pick = (a) => a[roll(a.length)];
const code = (n) => (n + 60466176).toString(36);

const SAYS = ['Support took nine days to answer', 'Paid on time every week so far', 'The onboarding test is broken on Firefox', 'Is this worth it for a beginner?', 'I wish they showed how much work is left', 'Switched here from another platform and the pay is lower', 'My project was paused without any notice', 'How long does verification take?', 'The rubric is confusing', 'Great for flexible hours'];

export function world() {
  const subs = new Map();
  const posts = [];
  const comments = new Map();
  let id = 1;
  const sub = (name, members, extra = {}) => { subs.set(name.toLowerCase(), { name, members, ...extra }); };
  const post = (subreddit, title, selftext, age, extra = {}) => { const p = { id: code(id++), subreddit, title, selftext, createdUtc: now - Math.floor(age * DAY), author: `person_${roll(400)}`, score: roll(90), ...extra }; posts.push(p); comments.set(p.id, []); return p; };
  const reply = (p, parent, body, age, extra = {}) => { const c = { id: code(1e6 + id++), body, parentId: parent ? `t1_${parent.id}` : `t3_${p.id}`, linkId: `t3_${p.id}`, subreddit: p.subreddit, createdUtc: now - Math.floor(age * DAY), author: `person_${roll(400)}`, score: roll(30), kids: [], ...extra }; (parent ? parent.kids : comments.get(p.id)).push(c); return c; };

  sub('joinhandshakeai', 1240);
  sub('WFHJobs', 410000);
  sub('jobs', 1900000);
  sub('networking', 380000);
  sub('handshake', 900);
  sub('closed_club', 50, { type: 'PRIVATE' });
  sub('MechanicalKeyboards', 1300000);

  // The subreddit named after it: 1,400 posts over a year, more than Reddit lists.
  for (let i = 0; i < 1400; i++) {
    const age = 0.05 + i * 0.26;
    const p = post('joinhandshakeai', `${pick(SAYS)} (${i})`, i % 3 ? 'Has anyone else seen this?' : '', age, { score: i > 1000 ? 100 + roll(900) : roll(60) });
    for (let k = roll(4); k > 0; k--) { const c = reply(p, null, pick(SAYS), age * 0.9); if (roll(2)) { const d = reply(p, c, 'Same here.', age * 0.8); if (roll(2)) reply(p, d, 'It worked after I wrote to them again.', age * 0.7); } }
  }
  // Mentions elsewhere, and look-alikes that aren't about it.
  for (let i = 0; i < 40; i++) { const p = post(pick(['WFHJobs', 'jobs']), `Handshake AI: ${pick(SAYS).toLowerCase()}`, 'Started last month.', 1 + i * 8, { score: 200 - i }); const c = reply(p, null, 'I left after two weeks.', i * 7); reply(p, c, 'Why?', i * 6.5); }
  post('jobs', 'HAI paid me today', 'Took a month.', 2);
  post('jobs', 'Anyone tried HandshakeAI for coding tasks?', '', 3);
  for (let i = 0; i < 60; i++) post('networking', `TLS handshake fails with an AI proxy ${i}`, 'Certificate problem.', i * 5, { score: 900 });
  for (let i = 0; i < 30; i++) post('jobs', `Weekly thread ${i}`, 'Anything goes', i * 7);
  post('jobs', 'Handshake AI (deleted by its author)', '[deleted]', 2, { removedByCategory: 'deleted' });
  post('jobs', 'Handshake AI, adults only', 'x', 2, { over18: true });

  // One enormous conversation, 14 levels deep in places.
  const big = post('WFHJobs', 'Handshake AI megathread', 'Ask anything here.', 4, { score: 5000 });
  let last = null;
  for (let i = 0; i < 1300; i++) {
    const deep = i % 26;
    last = reply(big, deep && deep < 14 ? last : null, `Megathread answer ${i}`, 3.9 - i * 0.002);
  }
  reply(big, null, '[deleted]', 1, { author: '[deleted]' });
  reply(big, null, 'I am a bot.', 1, { author: 'AutoModerator' });
  // A quiet hobby subreddit, for reading whole.
  for (let i = 0; i < 230; i++) { const p = post('MechanicalKeyboards', `My build number ${i}`, 'Pictures inside', i * 0.4); reply(p, null, 'What switches?', i * 0.39); }

  posts.sort((a, b) => b.createdUtc - a.createdUtc);
  return { subs, posts, comments, big };
}

const all = (list) => list.reduce((n, c) => n + 1 + all(c.kids), 0);
const TIMES = { hour: 1 / 24, day: 1, week: 7, month: 30.5, year: 365.25, all: 1e9 };

/** `w.trouble(call, request)` may throw, to imitate Reddit being busy or refusing. */
export function plugins(w, { delay = 0 } = {}) {
  const calls = [];
  const count = (p) => all(w.comments.get(p.id));
  const asPost = (p) => ({ kind: 't3', data: { ...p, name: `t3_${p.id}`, kids: undefined, authorFullname: p.author.startsWith('[') ? undefined : `t2_${p.author.replace(/\W|_/g, '')}`, subredditId: 't5_abc', numComments: count(p), permalink: `/r/${p.subreddit}/comments/${p.id}/x/`, url: `https://www.reddit.com/r/${p.subreddit}/comments/${p.id}/x/`, selftextHtml: '' } });
  const listing = (rows, { after, limit = 25 }, most) => {
    const capped = rows.slice(0, most);
    const at = after ? capped.findIndex((p) => `t3_${p.id}` === after) + 1 : 0;
    const page = capped.slice(at, at + Math.min(limit, 100));
    return { kind: 'Listing', data: { children: page.map(asPost), after: at + page.length < capped.length && page.length ? `t3_${page.at(-1).id}` : undefined, before: at ? `t3_${page[0]?.id}` : undefined } };
  };
  const inSub = (name) => {
    const s = w.subs.get(String(name).toLowerCase());
    if (!s) throw new Error('2 UNKNOWN: failed to make request: http status 404 Not Found');
    if (s.type === 'PRIVATE') throw new Error('2 UNKNOWN: failed to make request: http status 403 Forbidden');
    return (p) => p.subreddit === s.name;
  };
  const within = (t) => (p) => p.createdUtc > now - (TIMES[t] ?? 1e9) * DAY;

  const asComment = (c, depth, replyList) => ({ kind: 't1', data: { id: c.id, name: `t1_${c.id}`, body: c.body, author: c.author, authorFullname: c.author.startsWith('[') ? undefined : `t2_${c.author.replace(/\W|_/g, '')}`, parentId: c.parentId, linkId: c.linkId, subreddit: c.subreddit, subredditId: 't5_abc', createdUtc: c.createdUtc, score: c.score, depth, permalink: `/r/${c.subreddit}/comments/${c.linkId.slice(3)}/x/${c.id}/`, replyList } });
  /** Reddit fills the tree breadth first up to a limit, ten levels deep, and marks what it left out. */
  function tree(roots, parentId, limit, base) {
    const chosen = new Set();
    let level = roots;
    for (let d = 0; d < 10 && chosen.size < limit && level.length; d++) { for (const c of level) if (chosen.size < limit) chosen.add(c); level = level.filter((c) => chosen.has(c)).flatMap((c) => c.kids); }
    const lay = (kids, parent, depth) => {
      const rows = kids.filter((c) => chosen.has(c)).map((c) => asComment(c, depth, c.kids.length ? { kind: 'Listing', data: { children: lay(c.kids, `t1_${c.id}`, depth + 1) } } : undefined));
      const left = kids.filter((c) => !chosen.has(c));
      // Past the tenth level it sends "continue this thread": a marker with nothing in it.
      if (left.length) rows.push({ kind: 'more', data: { parentId: parent, depth, count: all(left), children: depth - base >= 10 ? [] : left.map((c) => c.id) } });
      return rows;
    };
    return lay(roots, parentId, base);
  }
  const everyComment = (postId) => { const out = new Map(); const walk = (l) => { for (const c of l) { out.set(c.id, c); walk(c.kids); } }; walk(w.comments.get(postId) ?? []); return out; };

  const answers = {
    SearchPosts(r) {
      const q = r.q.trim();
      const text = (p) => `${p.title} ${p.selftext}`.toLowerCase();
      const words = q.replaceAll('"', '').toLowerCase().split(/\s+/);
      const hit = /^".*"$/.test(q) ? (p) => new RegExp(`(^|\\W)${q.slice(1, -1).toLowerCase()}(\\W|$)`).test(text(p)) : (p) => words.every((x) => text(p).split(/\W+/).includes(x));
      const rows = w.posts.filter((p) => hit(p) && within(r.t)(p)).filter(r.restrictSr ? inSub(r.subreddit) : () => true);
      if (r.sort === 'comments') rows.sort((a, b) => count(b) - count(a)); else if (r.sort !== 'new') rows.sort((a, b) => b.score - a.score);
      return listing(rows, r, 250);
    },
    New: (r) => listing(w.posts.filter(inSub(r.subreddit)), r, 1000),
    Sort: (r) => listing(w.posts.filter(inSub(r.subreddit)).filter(within(r.t)).sort((a, b) => b.score - a.score), r, 1000),
    Comments(r) {
      const p = w.posts.find((x) => x.id === r.article);
      if (!p) throw new Error('http status 404 Not Found');
      let children;
      if (r.comment) { const c = everyComment(p.id).get(r.comment); children = c ? [asComment(c, 0, { kind: 'Listing', data: { children: tree(c.kids, `t1_${c.id}`, r.limit ?? 200, 1) } })] : []; } else children = tree(w.comments.get(p.id), `t3_${p.id}`, r.limit ?? 200, 0);
      return { listings: [{ kind: 'Listing', data: { children: [asPost(p)] } }, { kind: 'Listing', data: { children } }] };
    },
    MoreChildren(r) {
      const known = everyComment(r.linkId.slice(3));
      const things = [];
      const depthOf = (c) => { let d = 0; for (let x = c; x.parentId.startsWith('t1_'); x = known.get(x.parentId.slice(3))) d++; return d; };
      const lay = (c, room) => { things.push(asComment(c, depthOf(c))); if (room > 0) for (const k of c.kids) lay(k, room - 1); else if (c.kids.length) things.push({ kind: 'more', data: { parentId: `t1_${c.id}`, depth: depthOf(c) + 1, children: c.kids.map((k) => k.id) } }); };
      for (const i of r.children) if (known.has(i)) lay(known.get(i), 2);
      return { json: { errors: [], data: { things } } };
    },
    PersistedQuery(r) {
      if (r.operationName !== 'GetSubredditInfoByName') throw new Error(`unexpected query ${r.operationName}`);
      const s = w.subs.get(String(r.variables.name).toLowerCase());
      return { data: { subredditInfoByName: s ? { name: s.name, subscribersCount: s.members, type: s.type ?? 'PUBLIC', isNsfw: false, isQuarantined: false } : null } };
    },
    SubmitCustomPost: () => ({ json: { errors: [], data: { id: 'new1', url: 'https://www.reddit.com/r/test/comments/new1/' } } }),
  };
  const service = new Proxy({}, { get: (_, call) => async (request) => {
    calls.push({ call, request });
    if (delay) await new Promise((ok) => { setTimeout(ok, delay / 2 + Math.random() * delay); });
    await w.trouble?.(call, request);
    if (!answers[call]) throw new Error(`The imitation doesn't do ${String(call)}`);
    return structuredClone(answers[call](request));
  } });
  return { calls, config: { use: () => service, uses: () => true } };
}

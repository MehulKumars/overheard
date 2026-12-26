// Runs searches for the MCP server, with the website's own engine and sources. Everything stays in memory:
// nothing is written to disk, and closing the assistant forgets it all.
import { engine } from '../../site/js/engine-core.js';
import { LIVE, byId, byPrefix, Plain, names } from '../../site/js/sources.js';
import { place } from '../../site/js/common.js';
import { Ask, PLATFORMS } from '../../site/js/assistant.js';
import bytes from '../../site/engine.wasm';

const APP = 'https://mehulkumars.github.io/overheard/app/';
/** What suits most topics. Stack Exchange and GitHub are for technical ones, and are asked for by name. */
const USUAL = ['reddit', 'bluesky', 'hackernews', 'appstore', 'lemmy'];
/** Assistants give up on a tool after about a minute, so answer before that with whatever has arrived. */
const PATIENCE = 45;
const KEEP = 6;
const HELD = 60000;
const encoder = new TextEncoder();
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
/** An app that has no key to pass on may send its own placeholder, "${user_config.…}", instead. */
const key = () => { const k = process.env.YOUTUBE_API_KEY?.trim(); return k && !k.startsWith('${') ? k : null; };

/** The same problems the website explains, worded for an assistant that has tools instead of buttons. */
const WORDED = {
  down: 'The volunteer archive this reads Reddit from isn\'t answering. Live Reddit is only available in Overheard\'s Reddit app, which an assistant can\'t use.',
  key: 'YouTube needs a free API key of the person\'s own, set as YOUTUBE_API_KEY.',
};

/** One engine for each search, so searches never mix. */
async function open() {
  const waiting = new Map();
  let next = 1;
  const { ready, handle } = engine(({ id, result, error }) => { const w = waiting.get(id); waiting.delete(id); if (error == null) w?.ok(result); else w?.no(new Error(error)); }, bytes);
  await ready;
  return (op, params = {}, data) => new Promise((ok, no) => {
    const id = next++;
    waiting.set(id, { ok, no });
    handle({ id, request: { op, now: Math.floor(Date.now() / 1000), ...params }, data });
  });
}

/** Put one reply from a source into the engine, and report what was new. */
async function take(call, batch, about, { data, hint }) {
  if (Array.isArray(data) && !data.length) return { added: 0, posts: [] };
  try { return await call('ingest', { name: 'reply.json', batch, about, ...hint }, encoder.encode(JSON.stringify(data))); } catch (e) {
    if (/no posts|recognises/.test(e.message)) return { added: 0, posts: [] };
    throw e;
  }
}

async function collect(run, src, config, s, { signal, say }) {
  const x = { signal, key: src.id === 'youtube' ? key() : null, say: (t) => say(`${src.name}: ${t}`), found: () => {}, used: (subs) => { run.subs = subs; }, note: (t) => { run.note = t; } };
  const steps = src.run(config, x);
  try {
    if (src.id === 'youtube' && !x.key) throw new Plain('', 'key');
    let step = await steps.next();
    while (!step.done) {
      if (signal.aborted) throw signal.reason;
      const report = await take(s.call, run.batch, s.topic, step.value);
      run.added += report.added;
      s.items += report.added;
      if (step.value.say) say(`${src.name}: ${step.value.say}`);
      if (s.items > HELD) { run.state = 'full'; return; }
      step = await steps.next(report);
    }
    run.state = 'done';
    if (src.id === 'reddit') {
      const { days } = await src.check({ signal: AbortSignal.timeout(8000) }).catch(() => ({}));
      if (days > 1) run.note = `The archive is behind: its newest post is ${days} days old.`;
    }
  } catch (e) {
    if (signal.aborted) { run.state = 'late'; return; }
    run.state = 'failed';
    run.note = WORDED[e.code] ?? (e instanceof Plain ? e.message : `Something went wrong: ${e.message}`);
    if (!(e instanceof Plain)) console.error(e);
  }
}

export function desk({ patience = PATIENCE } = {}) {
  const searches = new Map();
  let made = 0;

  async function start({ topic, title, link, jobs }, ctx) {
    const call = await open();
    // Accounts are only ever a number, and a different one in every search.
    await call('reset', { salt: crypto.randomUUID() });
    const s = {
      id: `s${++made}`, topic, name: title, link, call, items: 0, tried: new Set(),
      runs: jobs.map(([platform], i) => ({ platform, batch: i + 1, state: 'running', added: 0, note: '', seconds: patience })),
      ask: (op, params = {}) => call(op, { about: topic, ...params }),
      async fill(conversation, { signal }) {
        const src = byPrefix[conversation.split(':')[0]];
        const run = s.runs.find((r) => r.platform === src?.id);
        if (!run || s.tried.has(conversation) || run.state === 'failed') return false;
        s.tried.add(conversation);
        let changed = 0;
        for await (const step of src.open(conversation, { signal: AbortSignal.any([signal, AbortSignal.timeout(40000)]), key: src.id === 'youtube' ? key() : null })) { const r = await take(call, run.batch, topic, step); changed += r.added + (r.already ?? 0); }
        return changed > 0;
      },
    };
    searches.set(s.id, s);
    // Each one holds a few megabytes. The oldest makes way.
    for (const id of searches.keys()) if (searches.size > KEEP) searches.delete(id);
    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(patience * 1000)]);
    await Promise.all(jobs.map(([id, config], i) => collect(s.runs[i], byId[id], config, s, { signal, say: ctx.say })));
    ctx.signal.throwIfAborted();
    return s;
  }

  return {
    search(a, ctx) {
      const exact = place(a.topic);
      if (exact) return this.whole({ community: a.topic, days: a.days }, ctx);
      const after = a.after ?? ymd(Date.now() - a.days * 864e5);
      const common = { words: a.topic, after, before: a.before ? ymd(Date.parse(a.before) + 864e5) : '', max: 200, replies: true };
      const own = { reddit: { subs: (a.subreddits ?? []).join(',') }, stackexchange: { site: a.stackexchange_site ?? 'stackoverflow' }, lemmy: { site: 'lemmy.world' }, github: { repo: a.github_repo ?? '' }, youtube: { videos: '' } };
      const wanted = a.platforms?.length ? a.platforms : [...USUAL, ...(key() ? ['youtube'] : []), ...(a.stackexchange_site ? ['stackexchange'] : []), ...(a.github_repo ? ['github'] : []), ...(a.subreddits?.length ? ['reddit'] : [])];
      return start({ topic: a.topic, title: names(a.topic).join(' or '), link: `${APP}#/?q=${encodeURIComponent(a.topic)}`, jobs: [...new Set(wanted)].map((id) => [id, { ...common, ...own[id] }]) }, ctx);
    },
    whole({ community, days }, ctx) {
      const p = place(community);
      if (!p) throw new Ask('Write a Lemmy community as name@server, for example technology@lemmy.world, or a subreddit as r/name.');
      return start({ topic: '', title: p.name, link: `${APP}#/?q=${encodeURIComponent(p.name)}`, jobs: [[p.id, { ...p.config, whole: true, replies: true, words: '', after: ymd(Date.now() - days * 864e5), before: '', site: 'lemmy.world' }]] }, ctx);
    },
    find(id) {
      const s = searches.get(String(id).trim());
      if (!s) throw new Ask(searches.size ? `There's no open search "${id}". These are open: ${[...searches.values()].map((x) => `${x.id} (${x.name})`).join(', ')}.` : 'No search is open. Start with search_topic.');
      return s;
    },
    check: ({ signal }) => Promise.all(LIVE.map(async (src) => {
      if (src.id === 'youtube' && !key()) return { platform: src.id, text: WORDED.key };
      const text = await src.check({ signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]), key: key() }).then((r) => r.text, (e) => (src.id === 'reddit' ? WORDED.down : e instanceof Plain ? e.message : 'Not answering.'));
      return { platform: src.id, text };
    })).then((all) => all.filter((x) => x.platform in PLATFORMS)),
  };
}

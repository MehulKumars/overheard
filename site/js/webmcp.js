// Lets an assistant built into the browser use this page the way a person would, through WebMCP.
// The browser provides `document.modelContext`. Where it doesn't, nothing here runs.
// https://developer.chrome.com/docs/ai/webmcp/imperative-api
import { app, ask, itemCount } from './state.js';
import { LIVE, Plain } from './sources.js';
import { place } from './common.js';
import { complete, watchRuns } from './collect.js';
import { form, remember, startSearch, startWhole } from './search.js';
import { newPicks } from './subreddits.js';
import { store } from './store.js';
import { Ask, PLATFORMS, TOOLS } from './assistant.js';

const PATIENCE = 45;
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The search on screen, in the shape the tools expect. */
function current() {
  const p = app.project;
  const runs = app.runs.filter((r) => r.project === p && r.source in PLATFORMS).map((r) => ({ platform: r.source, state: { done: 'done', running: 'running', failed: 'failed', stopped: 'failed' }[r.state], added: r.added, note: r.state === 'stopped' ? 'It was stopped.' : r.state === 'failed' ? r.say : r.note ?? '' }));
  return {
    id: p.id, name: p.name, topic: p.about, link: null,
    runs: runs.length ? runs : p.batches.filter((b) => b.source in PLATFORMS).map((b) => ({ platform: b.source, state: 'done', added: b.count, note: '' })),
    ask, fill: (conversation) => complete(conversation),
  };
}

/** Wait for the search that just started, but not so long that the assistant gives up. */
async function finished(p, signal) {
  const busy = () => app.runs.some((r) => r.project === p && r.state === 'running');
  await new Promise((ok) => {
    const end = () => { clearTimeout(t); stop(); ok(); };
    const t = setTimeout(end, PATIENCE * 1000);
    const stop = watchRuns(() => { if (!busy()) end(); });
    signal?.addEventListener('abort', end, { once: true });
    if (!busy()) end();
  });
  signal?.throwIfAborted();
  if (app.project !== p) throw new Ask('The person opened another search while this one was running.');
}

async function begin(start, signal) {
  if (!(await start())) throw new Ask('The person chose to keep the search that was already running.');
  await finished(app.project, signal);
  return current();
}

const desk = {
  async search(a, { signal }) {
    if (place(a.topic)) return this.whole({ community: a.topic, days: a.days }, { signal });
    const key = await store.setting('youtube-key').catch(() => null);
    // The assistant's choices are for this search only. The person's own come back afterwards.
    const { on, when, from, to, site, repo, picks } = form;
    Object.assign(form, { on: new Set((a.platforms?.length ? a.platforms : ['reddit', 'bluesky', 'hackernews', 'appstore', 'lemmy', ...(key ? ['youtube'] : []), ...(a.stackexchange_site ? ['stackexchange'] : []), ...(a.github_repo ? ['github'] : [])])), when: 'pick', from: a.after ?? ymd(Date.now() - a.days * 864e5), to: a.before ?? '', site: a.stackexchange_site ?? site, repo: a.github_repo ?? '', picks: newPicks() });
    for (const s of a.subreddits ?? []) { form.picks.added.push(s.replace(/^\/?r\//i, '')); form.picks.said.set(form.picks.added.at(-1), true); }
    return begin(async () => { try { return await startSearch(a.topic); } finally { Object.assign(form, { on, when, from, to, site, repo, picks }); remember(); } }, signal);
  },
  whole({ community, days }, { signal }) {
    const p = place(community);
    if (!p) throw new Ask('Write a Lemmy community as name@server, for example technology@lemmy.world, or a subreddit as r/name.');
    return begin(() => startWhole([p], String(Math.round(days))), signal);
  },
  find(id) {
    if (app.project.id !== id) throw new Ask(itemCount(app.project) ? `That search isn't on screen. The one that is: ${app.project.id} (${app.project.name}).` : 'No search is open. Start with search_topic.');
    return current();
  },
  check: ({ signal }) => Promise.all(LIVE.map(async (src) => {
    const key = src.id === 'youtube' ? await store.setting('youtube-key').catch(() => null) : null;
    if (src.id === 'youtube' && !key) return { platform: src.id, text: 'Not connected. The person can add a free key in Settings.' };
    const wait = AbortSignal.timeout(15000);
    return { platform: src.id, text: await src.check({ signal: signal ? AbortSignal.any([signal, wait]) : wait, key }).then((r) => r.text, (e) => (e instanceof Plain ? e.message : 'Not answering.')) };
  })),
};

/** Offer the tools, if this browser has somewhere to offer them. */
export function offer(context = document.modelContext) {
  if (typeof context?.registerTool !== 'function') return;
  for (const t of TOOLS) {
    const starts = t.name === 'search_topic' || t.name === 'read_community';
    // A search changes what's on screen and is remembered in this browser. The rest only read.
    Promise.resolve(context.registerTool({
      name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema,
      annotations: { readOnlyHint: !starts, untrustedContentHint: true },
      execute: async (args, { signal } = {}) => { try { return await t.run(args ?? {}, desk, { signal, say: () => {} }); } catch (e) { signal?.throwIfAborted(); if (!(e instanceof Ask)) console.warn(e); return e instanceof Ask ? e.message : `That didn't work: ${e.message}`; } },
    })).catch((e) => console.warn(`This browser didn't accept the tool ${t.name}: ${e.message}`));
  }
}

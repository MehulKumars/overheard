// What the app knows right now, and the few things every screen needs to do.
import { Engine } from './engine.js';
import { store } from './store.js';
import { toast } from './dom.js';

// Each search is stored as a "project": what was asked, what came back, and the quotes kept from it.
export const app = { engine: new Engine(), project: null, view: 'home', arg: '', runs: [], render: () => {}, changed: () => {} };

/** `about` is what the search was for. It's empty for whole subreddits and opened files, where everything counts. */
export const newProject = (name, about = '', form = null) => ({ id: crypto.randomUUID(), salt: crypto.randomUUID(), name, about, form, reach: '', created: Date.now(), batches: [], next: 1, pins: [], mute: [], names: [], brief: {} });

export const itemCount = (p) => p.batches.reduce((n, b) => n + (b.count || 0), 0);
export const worthKeeping = (p) => p.batches.some((b) => b.count || b.lookup?.length || b.waiting);

/** Ask the engine something about the current search. */
export const ask = (op, params = {}) => {
  const p = app.project;
  return app.engine.call(op, { about: p.about ?? '', reach: p.reach ?? '', keep: p.batches.filter((b) => b.source === 'file' || b.source === 'sample').map((b) => b.id), mute: p.mute, ...params });
};

// How the list is narrowed. Shared, because the overview and downloads follow it too.
const blank = () => ({ src: '', sort: 'newest', days: '', words: '', cat: '', by: 0, shown: 40 });
export let list = blank();
export const resetList = () => { list = blank(); };
/** The narrowing as the engine's own query. */
export const narrowed = (withSource = true) => [list.words, list.cat && `signal:${list.cat}`, list.days && `after:${list.days}d`, withSource && list.src && `from:${list.src}`].filter(Boolean).join(' ');

export async function save() {
  try { await store.saveProject(app.project); } catch (e) { toast(`Couldn't save: ${e.message}`); }
}

/** Write one batch of items to disk. */
export async function saveBatch(id) {
  const bytes = await app.engine.call('dump', { batch: id });
  await store.saveItems(app.project.id, id, bytes);
}

let loading = { id: null, done: null };

/** Put the current search into the engine, once. Screens that need posts wait for this. */
export function loaded() {
  if (loading.id !== app.project.id) loading = { id: app.project.id, done: loadEngine() };
  return loading.done;
}

export async function loadEngine() {
  const p = app.project;
  await app.engine.call('reset', { salt: p.salt });
  const lost = [];
  for (const b of p.batches) {
    const data = await store.items(p.id, b.id).catch(() => null);
    if (data) await app.engine.call('restore', { batch: b.id }, { data }); else if (b.count) lost.push(b.label);
  }
  // YouTube's rules: data from its API is refreshed or deleted within 30 days.
  const gone = await app.engine.call('expire');
  if (gone.removed) {
    for (const id of gone.batches) { await saveBatch(id); const b = p.batches.find((x) => x.id === id); if (b) b.count = 0; }
    toast(`${gone.removed} YouTube items passed their 30-day limit and were deleted. Check for new posts to fetch them again.`);
  }
  if (lost.length) toast(`The browser cleared some saved data: ${lost.join(', ')}.`);
}

export function go(view, arg = '') {
  const hash = `#/${view === 'home' ? '' : view}${arg ? `/${encodeURIComponent(arg)}` : ''}`;
  if (location.hash === hash || (!location.hash && hash === '#/')) app.render(); else location.hash = hash;
}

export const pinned = (id) => app.project.pins.some((p) => p.id === id);

export function togglePin(card, text) {
  const p = app.project;
  if (pinned(card.id)) p.pins = p.pins.filter((x) => x.id !== card.id);
  else p.pins.push({ id: card.id, text: text ?? '', note: '', heading: card.heading, community: card.community });
  save();
  return pinned(card.id);
}

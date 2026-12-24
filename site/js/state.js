// What the app knows right now, and the few things every view needs to do.
import { Engine } from './engine.js';
import { store } from './store.js';
import { toast } from './dom.js';

export const app = { engine: new Engine(), project: null, q: '', view: 'collect', runs: [], render: () => {}, nav: () => {} };

export const newProject = (name) => ({ id: crypto.randomUUID(), salt: crypto.randomUUID(), name, created: Date.now(), batches: [], next: 1, pins: [], mute: [], names: [], brief: {} });

export async function save() {
  app.nav();
  try { await store.saveProject(app.project); } catch (e) { toast(`Couldn't save: ${e.message}`); }
}

/** Write one batch of items to disk. */
export async function saveBatch(id) {
  const bytes = await app.engine.call('dump', { batch: id });
  await store.saveItems(app.project.id, id, bytes);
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
    toast(`${gone.removed} YouTube items passed their 30-day limit and were deleted. Run that collection again to refresh them.`);
  }
  if (lost.length) toast(`The browser cleared some saved data: ${lost.join(', ')}.`);
}

export function go(view, q = app.q) {
  const hash = `#/${view}${q ? `?q=${encodeURIComponent(q)}` : ''}`;
  if (location.hash === hash) app.render(); else location.hash = hash;
}

export const pinned = (id) => app.project.pins.some((p) => p.id === id);

export function togglePin(card, text) {
  const p = app.project;
  if (pinned(card.id)) p.pins = p.pins.filter((x) => x.id !== card.id);
  else p.pins.push({ id: card.id, text: text ?? '', note: '', heading: card.heading, community: card.community });
  save();
  return pinned(card.id);
}

/** Set, replace or remove one "key:value" part of a filter. */
export function withPart(q, key, value) {
  const rest = q.replace(new RegExp(`(^|\\s)${key}:\\S+`, 'g'), '').trim();
  return value ? `${rest} ${key}:${value}`.trim() : rest;
}
export const partOf = (q, key) => q.match(new RegExp(`(?:^|\\s)${key}:(\\S+)`))?.[1] ?? '';

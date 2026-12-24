// Saving, inside Reddit. Only the searches are remembered: what was typed, where and for which dates.
// Posts are read again each time a search is opened, so anything deleted from Reddit is gone from here too.

const KEY = 'overheard-searches';
const now = new Map();
const items = new Map();
const settings = new Map();

const read = () => { try { const all = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(all) ? all : []; } catch { return []; } };
const write = (all) => { try { localStorage.setItem(KEY, JSON.stringify(all.slice(0, 60))); } catch { /* storage is off in this browser, so searches last until the page closes */ } };

/** A search without anything anyone wrote. Kept quotes become a reference and the note made about them. */
const bare = ({ salt, found, runs, ...p }) => ({ ...p, found: (found ?? []).map(({ name, members, own }) => ({ name, members, own })), pins: p.pins.map(({ id, note }) => ({ id, note })), batches: p.batches.filter((b) => b.recipe).map(({ id, label, source, recipe, subs, at }) => ({ id, label, source, recipe, subs, at, count: 0, waiting: true })) });

export const store = {
  async projects() {
    const kept = read().filter((p) => p?.id && Array.isArray(p.batches) && !now.has(p.id)).map((p) => ({ mute: [], names: [], brief: {}, pins: [], ...p, salt: crypto.randomUUID() }));
    return [...now.values()].map((p) => structuredClone(p)).concat(kept);
  },
  async saveProject(p) {
    now.set(p.id, structuredClone(p));
    if (p.batches.some((b) => b.recipe)) write([bare(p), ...read().filter((x) => x.id !== p.id)]);
  },
  async saveItems(project, batch, bytes) { items.set(`${project}/${batch}`, bytes.slice()); },
  async items(project, batch) { return items.get(`${project}/${batch}`)?.slice() ?? null; },
  async dropItems(project, batch) { items.delete(`${project}/${batch}`); },
  async dropProject(id) { now.delete(id); for (const k of items.keys()) if (k.startsWith(`${id}/`)) items.delete(k); write(read().filter((p) => p.id !== id)); },
  async setting(k) { return settings.get(k) ?? null; },
  async set(k, v) { settings.set(k, v); },
  async wipe() { now.clear(); items.clear(); settings.clear(); try { localStorage.removeItem(KEY); } catch { /* nothing was stored */ } },
};

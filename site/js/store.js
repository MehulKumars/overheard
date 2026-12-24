// Projects live in this browser's IndexedDB. Nothing here talks to a server.

const NAME = 'overheard';
let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => { for (const s of ['projects', 'items', 'settings']) r.result.createObjectStore(s); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = null; }; resolve(r.result); };
    r.onerror = () => { opening = null; reject(r.error); };
    r.onblocked = () => reject(new Error('Close other Overheard tabs and try again.'));
  });
  return opening;
}

async function run(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = t.onabort = () => reject(t.error?.name === 'QuotaExceededError' ? new Error('This browser is out of storage space. Delete an old project or free up disk space, then try again.') : t.error);
  });
}

async function squeeze(bytes, Stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new Stream('gzip'))).arrayBuffer());
}

export const store = {
  projects: () => run('projects', 'readonly', (s) => s.getAll()),
  saveProject: (p) => run('projects', 'readwrite', (s) => s.put(structuredClone(p), p.id)),
  async saveItems(project, batch, bytes) { const gz = await squeeze(bytes, CompressionStream); return run('items', 'readwrite', (s) => s.put(gz, `${project}/${batch}`)); },
  async items(project, batch) { const gz = await run('items', 'readonly', (s) => s.get(`${project}/${batch}`)); return gz ? squeeze(gz, DecompressionStream) : null; },
  dropItems: (project, batch) => run('items', 'readwrite', (s) => s.delete(`${project}/${batch}`)),
  async dropProject(id) {
    await run('items', 'readwrite', (s) => s.delete(IDBKeyRange.bound(`${id}/`, `${id}/\uffff`)));
    await run('projects', 'readwrite', (s) => s.delete(id));
  },
  setting: (k) => run('settings', 'readonly', (s) => s.get(k)),
  set: (k, v) => run('settings', 'readwrite', (s) => (v == null ? s.delete(k) : s.put(v, k))),
  async wipe() { const db = await open(); db.close(); opening = null; await new Promise((ok, no) => { const r = indexedDB.deleteDatabase(NAME); r.onsuccess = ok; r.onerror = () => no(r.error); r.onblocked = () => no(new Error('Close other Overheard tabs first, then try again.')); }); },
};

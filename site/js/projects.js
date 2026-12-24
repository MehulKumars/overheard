// Starting, opening, sharing and deleting searches.
import { app, newProject, save, loaded, go, worthKeeping, resetList } from './state.js';
import { store } from './store.js';
import { toast, download, slug, confirmBox, promptBox } from './dom.js';
import { running } from './collect.js';

export function openProject(p) {
  app.project = p;
  app.runs = [];
  try { localStorage.setItem('overheard-project', p.id); } catch { /* private window */ }
}

/** Only one search is open at a time, so leaving one that's still collecting stops it. */
export async function free() {
  if (!running()) return true;
  if (!(await confirmBox(`“${app.project.name}” is still collecting. Stop it?`, 'What has arrived so far is kept, and you can check for more later.', 'Stop it', 'Let it finish'))) return false;
  for (const r of app.runs) if (r.state === 'running') r.abort.abort(new Error('stopped'));
  await new Promise((ok) => { setTimeout(ok, 400); });
  return true;
}

export async function recent() {
  const all = await store.projects().catch(() => []);
  // Searches that found nothing aren't worth listing.
  for (const p of all) if (!worthKeeping(p) && p.id !== app.project?.id) store.dropProject(p.id).catch(() => {});
  const at = (p) => Math.max(p.created, ...p.batches.map((b) => b.at));
  return all.filter(worthKeeping).sort((a, b) => at(b) - at(a)).map((p) => ({ p, at: at(p) }));
}

export async function switchTo(p) {
  if (p.id !== app.project?.id) {
    if (!(await free())) return;
    openProject(p);
    resetList();
  }
  go('results');
}

export async function renameProject() {
  const name = await promptBox('Rename', 'Name', app.project.name, 'Rename');
  if (name) { app.project.name = name; await save(); app.changed(); }
}

export async function deleteProject(p = app.project) {
  if (!(await confirmBox(`Delete “${p.name}”?`, 'Its posts and everything you kept from them are removed from this browser. This can\'t be undone.', 'Delete'))) return false;
  if (p.id === app.project?.id) {
    for (const r of app.runs) if (r.state === 'running') r.abort.abort(new Error('stopped'));
    openProject(newProject('Untitled'));
  }
  await store.dropProject(p.id);
  toast(`Deleted “${p.name}”.`);
  return true;
}

export async function exportProject() {
  const p = app.project;
  await loaded();
  const decoder = new TextDecoder();
  const items = {};
  for (const b of p.batches) items[b.id] = decoder.decode(await app.engine.call('dump', { batch: b.id }));
  // The salt stays behind: without it the hashed usernames can't be tested against a guess.
  const { salt, ...rest } = p;
  download(`${slug(p.name)}.overheard.json`, new Blob([`{"overheard":1,"project":${JSON.stringify(rest)},"items":${JSON.stringify(items)}}`], { type: 'application/json' }));
}

export async function openProjectFile(file) {
  let d;
  try { d = JSON.parse(await file.text()); } catch { toast('That backup file is damaged.'); return; }
  if (d.overheard !== 1 || !d.project || !d.items) { toast('That isn\'t an Overheard backup.'); return; }
  if (!(await free())) return;
  const src = d.project;
  const fresh = newProject(String(src.name ?? 'Opened from a file').slice(0, 80), typeof src.about === 'string' ? src.about : '', src.form ?? null);
  Object.assign(fresh, { next: Number(src.next) || 1, pins: Array.isArray(src.pins) ? src.pins : [], mute: Array.isArray(src.mute) ? src.mute : [], names: Array.isArray(src.names) ? src.names : [], brief: src.brief ?? {}, batches: (Array.isArray(src.batches) ? src.batches : []).filter((b) => typeof d.items[b.id] === 'string') });
  const encoder = new TextEncoder();
  for (const b of fresh.batches) await store.saveItems(fresh.id, b.id, encoder.encode(d.items[b.id]));
  await store.saveProject(fresh);
  openProject(fresh);
  resetList();
  toast(`Opened “${fresh.name}”.`);
  go('results');
}

// Creating, switching, exporting and deleting projects.
import { app, newProject, save, loadEngine, go } from './state.js';
import { store } from './store.js';
import { h, toast, download, slug, confirmBox, promptBox } from './dom.js';
import { running } from './collect.js';

export async function openProject(p) {
  app.project = p;
  app.runs = [];
  try { localStorage.setItem('overheard-project', p.id); } catch { /* private window */ }
  await loadEngine();
}

async function free() {
  if (!running()) return true;
  if (!(await confirmBox('Stop the collection that\'s running?', 'What has arrived so far is kept.', 'Stop it'))) return false;
  for (const r of app.runs) if (r.state === 'running') r.abort.abort(new Error('stopped'));
  await new Promise((ok) => { setTimeout(ok, 400); });
  return true;
}

export async function switchTo(id) {
  if (!(await free())) { app.nav(); return; }
  const p = (await store.projects()).find((x) => x.id === id);
  if (p) { await openProject(p); go(p.batches.length ? 'read' : 'collect', ''); app.nav(); app.render(); }
}

export async function createProject() {
  if (!(await free())) { app.nav(); return; }
  const name = await promptBox('New project', 'What are you researching?', '', 'Create project');
  if (!name) { app.nav(); return; }
  await openProject(newProject(name));
  await save();
  go('collect', '');
  app.render();
}

export async function renameProject() {
  const name = await promptBox('Rename project', 'Name', app.project.name, 'Rename');
  if (name) { app.project.name = name; await save(); }
}

export async function deleteProject() {
  const p = app.project;
  if (!(await confirmBox(`Delete “${p.name}”?`, 'This removes its posts, comments and brief from this browser. It can\'t be undone.', 'Delete project'))) return;
  await store.dropProject(p.id);
  const rest = await store.projects();
  await openProject(rest[0] ?? newProject('My first project'));
  await save();
  toast(`Deleted “${p.name}”.`);
  go('collect', '');
  app.render();
}

export async function exportProject() {
  const p = app.project;
  const decoder = new TextDecoder();
  const items = {};
  for (const b of p.batches) items[b.id] = decoder.decode(await app.engine.call('dump', { batch: b.id }));
  // The salt stays behind: without it the hashed usernames can't be tested against a guess.
  const { salt, ...rest } = p;
  download(`${slug(p.name)}.overheard.json`, new Blob([`{"overheard":1,"project":${JSON.stringify(rest)},"items":${JSON.stringify(items)}}`], { type: 'application/json' }));
}

export async function openProjectFile(file) {
  let d;
  try { d = JSON.parse(await file.text()); } catch { toast('That project file is damaged.'); return; }
  if (d.overheard !== 1 || !d.project || !d.items) { toast('That isn\'t an Overheard project file.'); return; }
  const fresh = newProject(String(d.project.name ?? 'Imported project').slice(0, 80));
  const src = d.project;
  Object.assign(fresh, { next: Number(src.next) || 1, pins: Array.isArray(src.pins) ? src.pins : [], mute: Array.isArray(src.mute) ? src.mute : [], names: Array.isArray(src.names) ? src.names : [], brief: src.brief ?? {}, batches: (Array.isArray(src.batches) ? src.batches : []).filter((b) => typeof d.items[b.id] === 'string') });
  const encoder = new TextEncoder();
  for (const b of fresh.batches) await store.saveItems(fresh.id, b.id, encoder.encode(d.items[b.id]));
  await store.saveProject(fresh);
  await openProject(fresh);
  toast(`Opened “${fresh.name}”.`);
  go('read', '');
  app.render();
}

export async function projectPicker(select) {
  const all = (await store.projects()).sort((a, b) => b.created - a.created);
  if (!all.some((p) => p.id === app.project.id)) all.unshift(app.project);
  select.replaceChildren(...all.map((p) => h('option', { value: p.id, selected: p.id === app.project.id }, p.id === app.project.id ? app.project.name : p.name)), h('option', { value: '+' }, 'New project…'));
}

// Start-up, the bar along the top, and moving between screens.
import { h, fill, toast, icon, download, slug } from './dom.js';
import { app, ask, go, newProject, loaded, loadEngine, itemCount, narrowed, resetList, save } from './state.js';
import { store } from './store.js';
import { openProject, renameProject, deleteProject, exportProject } from './projects.js';
import { theme } from './views/settings.js';
import { running, loadSample, update } from './collect.js';
import { startSearch, refill, form } from './search.js';
import { filesDialog, watchDrops } from './files.js';
import { newPicks } from './subreddits.js';
import { host } from './host.js';

const TITLES = { home: 'Search', results: '', report: 'Report', video: 'Video', settings: 'Settings' };
// Older links and bookmarks.
const MOVED = { posts: 'results', read: 'results', signals: 'results', highlights: 'results', themes: 'results', trends: 'results', compare: 'results', places: 'results', brief: 'report', collect: 'home', add: 'home' };

const main = document.getElementById('main');
const again = document.getElementById('again');
const q = document.getElementById('q');
const tools = document.getElementById('tools');
const working = document.getElementById('working');
let turn = 0;
let screen = null;

/** "#/?q=notes app" fills in the search box. It never searches by itself: that's for the person to decide. */
function filledIn() {
  if (host.reddit || !/^#\/?\?/.test(location.hash)) return;
  const q = new URLSearchParams(location.hash.split('?')[1]).get('q')?.trim().slice(0, 200);
  history.replaceState(null, '', '#/');
  if (q) Object.assign(form, { words: q, picks: newPicks(), linked: true });
}

function route() {
  filledIn();
  const [path, arg = ''] = location.hash.replace(/^#\/?/, '').split('?')[0].split('/');
  const view = MOVED[path] ?? path;
  app.view = view in TITLES ? view : 'home';
  try { app.arg = app.view === 'results' ? decodeURIComponent(arg) : ''; } catch { app.arg = ''; }
}

app.render = async () => {
  const mine = ++turn;
  const fresh = () => mine === turn;
  route();
  document.body.dataset.view = app.view;
  again.hidden = app.view !== 'results' && app.view !== 'report';
  document.title = `${TITLES[app.view] || app.project.name} | Overheard`;
  drawTools();
  // Already on the results: only the right-hand side changes.
  if (app.view === 'results' && screen?.project === app.project) { await screen.show(); return; }
  main.classList.add('busy');
  // Big collections take a few seconds to index the first time. Say so instead of looking stuck.
  const slow = setTimeout(() => { if (fresh()) working.hidden = false; }, 900);
  let stage = h('div');
  let next = null;
  try {
    if (app.view === 'report') await loaded();
    // Built out of sight and shown only if nothing newer was asked for, so a slow screen can't cover a later one.
    const view = await import(`./views/${app.view}.js`);
    next = await view.default(stage, fresh);
  } catch (e) {
    console.error(e);
    stage = h('div', {}, h('div.hollow', {}, h('h2', {}, 'This screen couldn\'t open'), h('p', {}, e.message || 'Something went wrong.'), h('button.btn', { type: 'button', onclick: () => { screen = null; app.render(); } }, 'Try again')));
  }
  clearTimeout(slow);
  if (!fresh()) return;
  screen = next ?? null;
  fill(main, [...stage.childNodes]);
  working.hidden = true;
  main.classList.remove('busy');
  scrollTo(0, 0);
  if (app.view === 'home' && matchMedia('(pointer: fine)').matches) document.getElementById('words')?.focus({ preventScroll: true });
};

/** Something about the current search changed, such as its name or how much it holds. */
app.changed = () => { if (document.activeElement !== q) q.value = app.project.about || app.project.name; drawTools(); };

function drawTools() {
  const here = app.view === 'results' || app.view === 'report';
  if (document.activeElement !== q) q.value = app.project?.about || app.project?.name || '';
  const items = [];
  if (here && itemCount(app.project)) items.push(menu('Export', h('span', {}, 'Export'), downloads));
  if (here) items.push(menu('More', icon('more'), more));
  items.push(h('a.round', { href: '#/settings', 'aria-label': 'Settings', title: 'Settings' }, icon('gear')));
  // Redrawing would close a menu someone has open.
  if (!tools.querySelector('details[open]')) fill(tools, items);
}

const downloads = () => {
  const get = (format, type) => async () => {
    if (running()) toast('Still searching, so this is only what has arrived so far.');
    await loaded();
    const bytes = await ask('export', { q: narrowed(), format, scrub: false });
    download(`${slug(app.project.name)}.${format}`, new Blob([bytes], { type }));
  };
  if (host.reddit) return [['Report with sources', () => go('report')]];
  return [['Report with sources', () => go('report')], ['Conversations with replies (.md)', get('md', 'text/markdown')], ['Spreadsheet (.csv)', get('csv', 'text/csv')], ['Data (.json)', get('json', 'application/json')]];
};

const more = () => [
  app.project.batches.some((b) => b.recipe) && !running() ? ['Check for new posts', () => { go('results'); update(); }] : null,
  app.project.form && !app.project.form.whole ? [host.reddit ? 'Change places or dates' : 'Change platforms or dates', () => { refill(app.project.form); go('home'); }] : null,
  // Phones have no room for a separate Export button.
  ...(matchMedia('(max-width: 56rem)').matches && itemCount(app.project) ? downloads().map(([t, run]) => [/^Report/.test(t) ? t : `Export ${t[0].toLowerCase()}${t.slice(1)}`, run]) : []),
  host.reddit ? null : ['Add files', () => filesDialog(true)],
  ['Rename', renameProject],
  host.reddit ? null : ['Save a backup', exportProject],
  ['Delete', async () => { if (await deleteProject()) { screen = null; go('home'); } }],
].filter(Boolean);

/** A button that opens a short list of actions. */
function menu(label, face, items) {
  const list = h('div.menu-list');
  const d = h('details.menu', { class: `i-${label.toLowerCase()}`, ontoggle: () => { if (d.open) fill(list, items().map(([t, run]) => h('button', { type: 'button', onclick: () => { d.open = false; run(); } }, t))); } }, h('summary', { 'aria-label': label, title: label, class: label === 'More' ? 'round' : '' }, face, label === 'More' ? null : icon('down')), list);
  d.addEventListener('keydown', (e) => { if (e.key === 'Escape') { d.open = false; d.firstChild.focus(); } });
  return d;
}
document.addEventListener('click', (e) => { for (const d of document.querySelectorAll('.menu[open]')) if (!d.contains(e.target)) d.open = false; });

again.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = q.value.trim();
  if (!text) return;
  q.blur();
  refill({ ...app.project.form, words: text });
  // Subreddits, videos and repositories chosen for the last search rarely suit a different one.
  if (text !== app.project.about) Object.assign(form, { picks: newPicks(), repo: '', videos: '' });
  startSearch(text);
});

addEventListener('hashchange', () => app.render());
addEventListener('keydown', (e) => {
  if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !document.querySelector('dialog[open]')) {
    const box = document.getElementById(again.hidden ? 'words' : 'q');
    if (box) { e.preventDefault(); box.focus(); box.select(); }
  }
});
addEventListener('beforeunload', (e) => { if (running()) e.preventDefault(); });

/** The front page hands its search box over like this, so a link from elsewhere can't start a search. */
function handedOver() {
  try { const w = sessionStorage.getItem('overheard-go'); sessionStorage.removeItem('overheard-go'); return w; } catch { return null; }
}

async function start() {
  theme.apply(theme.get());
  app.engine.onrestart = loadEngine;
  host.start();
  if (!host.reddit) watchDrops(() => app.view === 'results');
  let all = [];
  try { all = await store.projects(); } catch { toast('This browser won\'t let Overheard save anything (private window?). It works, but your searches disappear when you close the tab.'); }
  let want = null;
  try { want = localStorage.getItem('overheard-project'); } catch { /* private window */ }
  openProject(all.find((p) => p.id === want) ?? newProject('Untitled'));
  // Searches from before this version were kept under their words but didn't record what they were about.
  if (app.project.about == null) app.project.about = '';
  const words = handedOver();
  if (words) { history.replaceState(null, '', '#/'); route(); await startSearch(words); } else {
    if (location.hash.startsWith('#/sample')) {
      if (!app.project.batches.some((b) => b.source === 'sample')) { openProject(newProject('Example: notes apps')); resetList(); await loadSample(); await save(); }
      history.replaceState(null, '', '#/results');
    }
    route();
    if ((app.view === 'results' || app.view === 'report') && !itemCount(app.project)) history.replaceState(null, '', '#/');
    await app.render();
  }
  if (host.reddit) return;
  if (document.modelContext) import('./webmcp.js').then((m) => m.offer()).catch((e) => console.warn(e));
  navigator.locks?.request('overheard', { ifAvailable: true }, (lock) => { if (lock) return new Promise(() => {}); toast('Overheard is open in another tab. Use one at a time, or changes can overwrite each other.'); return null; });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('../sw.js').catch(() => {});
}
start().catch((e) => { console.error(e); main.classList.remove('busy'); fill(main, h('div.hollow', {}, h('h2', {}, 'Overheard couldn\'t start'), h('p', {}, e.message), h('button.btn', { type: 'button', onclick: () => location.reload() }, 'Reload'))); });

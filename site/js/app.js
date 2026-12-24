// Start-up and routing.
import { h, fill, toast } from './dom.js';
import { app, go, newProject, loaded, loadEngine, itemCount } from './state.js';
import { store } from './store.js';
import { openProject } from './projects.js';
import { buildHead, drawHead, TABS } from './head.js';
import { theme } from './views/settings.js';
import { running, loadSample, watchRuns } from './collect.js';

const PAGES = { home: 'Search', add: 'Add more', video: 'Video', settings: 'Settings' };
// Older links and bookmarks.
const MOVED = { read: 'posts', signals: 'highlights', collect: 'home' };

const main = document.getElementById('main');
const head = document.getElementById('head');
const working = document.getElementById('working');
let turn = 0;
let last = '';

function route() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const view = MOVED[path] ?? path;
  app.view = TABS[view] || PAGES[view] ? view : 'home';
  app.q = TABS[app.view] ? new URLSearchParams(query).get('q') ?? '' : '';
}

app.head = drawHead;

/** Show the current screen. A quiet render swaps in new posts without dimming the page. */
app.render = async ({ quiet = false } = {}) => {
  const mine = ++turn;
  const fresh = () => mine === turn;
  route();
  const results = !!TABS[app.view];
  head.hidden = !results;
  document.getElementById('new').hidden = app.view === 'home';
  drawHead();
  document.title = `${results ? `${app.project.name}, ${TABS[app.view]}` : PAGES[app.view]} | Overheard`;
  const moved = last !== app.view;
  last = app.view;
  if (!quiet) main.classList.add('busy');
  // Big collections take a few seconds to index the first time. Say so instead of looking stuck.
  const slow = setTimeout(() => { if (fresh() && !quiet) working.hidden = false; }, 900);
  let stage = h('div');
  try {
    if (results) await loaded();
    if (results && !(await app.engine.call('overview')).items) fill(stage, nothing());
    else {
      // Built out of sight and shown only if nothing newer was asked for, so a slow screen can't cover a later one.
      const view = await import(`./views/${app.view === 'add' ? 'home' : app.view}.js`);
      await view.default(stage, fresh);
    }
  } catch (e) {
    console.error(e);
    stage = h('div', {}, h('div.empty', {}, h('h2', {}, 'This screen couldn\'t open'), h('p', {}, e.message || 'Something went wrong.'), h('button.btn', { type: 'button', onclick: () => app.render() }, 'Try again')));
  }
  clearTimeout(slow);
  if (!fresh()) return;
  fill(main, [...stage.childNodes]);
  working.hidden = true;
  main.classList.remove('busy');
  if (moved) {
    scrollTo(0, 0);
    head.querySelector('[aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    if (app.view === 'home' && matchMedia('(pointer: fine)').matches) document.getElementById('words')?.focus({ preventScroll: true });
  }
};

function nothing() {
  if (running()) return h('div.empty', {}, h('h2', {}, 'Looking…'), h('p', {}, 'The first posts appear here as soon as they arrive.'));
  return h('div.empty', {}, h('h2', {}, 'Nothing came back'), h('p', {}, app.runs.length ? 'The notes above say why. Try fewer or different words, another platform, or a longer period.' : 'This search is empty.'), h('button.btn', { type: 'button', onclick: () => go('home') }, 'Change the search'));
}

// While posts are arriving, refresh the list, but never under someone who has started reading.
let refreshed = 0;
let wasRunning = false;
watchRuns(() => {
  const busy = running();
  const finished = wasRunning && !busy;
  wasRunning = busy;
  if (!TABS[app.view]) return;
  const reading = scrollY > 300 || main.querySelector('.replies:not([hidden])') || document.querySelector('dialog[open]') || main.contains(document.activeElement);
  const empty = main.querySelector('.empty');
  if (finished) {
    refreshed = Date.now();
    if (!reading || empty) app.render({ quiet: true });
    else toast(`Finished: ${itemCount(app.project).toLocaleString('en')} posts and replies.`, { label: 'Refresh', run: () => app.render() });
  } else if (!reading && Date.now() - refreshed > (empty ? 700 : 4000) && app.runs.some((r) => r.added)) { refreshed = Date.now(); app.render({ quiet: true }); }
});

addEventListener('hashchange', () => app.render());
addEventListener('keydown', (e) => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !document.querySelector('dialog[open]')) { const box = document.getElementById(head.hidden ? 'words' : 'filter'); if (box) { e.preventDefault(); box.focus(); box.select(); } } });
addEventListener('beforeunload', (e) => { if (running()) e.preventDefault(); });

async function start() {
  theme.apply(theme.get());
  app.engine.onrestart = loadEngine;
  buildHead(head);
  let all = [];
  try { all = await store.projects(); } catch { toast('This browser won\'t let Overheard save anything (private window?). It works, but your searches disappear when you close the tab.'); }
  let want = null;
  try { want = localStorage.getItem('overheard-project'); } catch { /* private window */ }
  openProject(all.find((p) => p.id === want) ?? newProject('Untitled'));
  if (location.hash.startsWith('#/sample')) {
    if (!app.project.batches.some((b) => b.source === 'sample')) { openProject(newProject('Sample: notes apps')); await loadSample(); }
    history.replaceState(null, '', '#/posts');
  } else if (/^#\/(\w+)/.test(location.hash)) { route(); if (TABS[app.view] && !itemCount(app.project)) history.replaceState(null, '', '#/'); }
  await app.render();
  navigator.locks?.request('overheard', { ifAvailable: true }, (lock) => { if (lock) return new Promise(() => {}); toast('Overheard is open in another tab. Use one at a time, or changes can overwrite each other.'); return null; });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('../sw.js').catch(() => {});
}
start().catch((e) => { console.error(e); main.classList.remove('busy'); fill(main, h('div.empty', {}, h('h2', {}, 'Overheard couldn\'t start'), h('p', {}, e.message), h('button.btn', { type: 'button', onclick: () => location.reload() }, 'Reload'))); });

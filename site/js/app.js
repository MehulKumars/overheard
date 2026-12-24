// Start-up, routing and the frame around every view.
import { h, fill, toast, num } from './dom.js';
import { app, go, newProject, loadEngine } from './state.js';
import { store } from './store.js';
import { openProject, projectPicker, createProject, switchTo } from './projects.js';
import { theme } from './views/settings.js';
import { running, loadSample, onrun } from './collect.js';

const VIEWS = { collect: 'Collect', read: 'Read', signals: 'Signals', themes: 'Themes', trends: 'Trends', compare: 'Compare', places: 'Places and links', video: 'Video', brief: 'Brief', settings: 'Settings' };
const NEEDS_ITEMS = new Set(['read', 'signals', 'themes', 'trends', 'compare', 'places', 'brief']);
const HELP = [
  ['battery life', 'both words, in any form (charge finds charging)'], ['"battery life"', 'the exact phrase'], ['battery OR charger', 'either word'], ['-warranty', 'leave out items with this word'], ['price*', 'words that start with price'],
  ['signal:complaint', 'only complaints. Also request, question, money, switching, workaround, praise'], ['in:ObsidianMD', 'one community. Put a minus in front to leave it out'], ['from:hackernews', 'one source'], ['is:post', 'posts only. Also comment, answer, transcript, copy'],
  ['score:>50', 'more than 50 points'], ['after:2026-01-01', 'since a date. after:90d counts back from today'], ['before:2026-06-01', 'until a date'], ['link:github.com', 'items that link there'],
];

const main = document.getElementById('main');
const scope = document.getElementById('scope');
const picker = document.getElementById('project');
const working = document.getElementById('working');
let turn = 0;
let last = '';

function route() {
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  app.view = VIEWS[path] ? path : app.project?.batches.length ? 'signals' : 'collect';
  app.q = new URLSearchParams(query).get('q') ?? '';
  if (document.activeElement !== scope) scope.value = app.q;
  document.getElementById('clear').hidden = !app.q;
}

app.nav = () => {
  if (!app.project) return;
  const items = app.project.batches.reduce((n, b) => n + b.count, 0);
  fill(document.getElementById('nav'), Object.entries(VIEWS).map(([k, name]) => [k === 'video' || k === 'settings' ? h('hr') : null, h('a', { href: `#/${k}${app.q && k !== 'collect' && k !== 'settings' && k !== 'video' ? `?q=${encodeURIComponent(app.q)}` : ''}`, 'aria-current': k === app.view ? 'page' : null }, name, k === 'read' && items ? h('span', {}, num(items)) : k === 'brief' && app.project.pins.length ? h('span', { 'aria-label': `${app.project.pins.length} pinned` }, app.project.pins.length) : null)]));
  projectPicker(picker);
};

app.render = async () => {
  const mine = ++turn;
  const fresh = () => mine === turn;
  route();
  app.nav();
  document.title = `${VIEWS[app.view]}, ${app.project.name} | Overheard`;
  const moved = last !== app.view;
  last = app.view;
  main.classList.add('busy');
  // Big collections take a few seconds to index the first time. Say so instead of looking stuck.
  const slow = setTimeout(() => { if (fresh()) working.hidden = false; }, 900);
  try {
    if (NEEDS_ITEMS.has(app.view) && !(await app.engine.call('overview')).items) {
      if (fresh()) fill(main, h('header', {}, h('h1', {}, VIEWS[app.view])), h('div.empty', {}, h('h2', {}, running() ? 'The first items are on their way' : 'Nothing collected yet'), h('p', {}, running() ? 'Come back in a moment, or watch progress on the Collect screen.' : 'Search a few communities or add a file, and this screen fills in.'), h('div.row', {}, h('button.btn', { type: 'button', onclick: () => go('collect', '') }, 'Collect something'), running() ? null : h('button.btn.quiet', { type: 'button', onclick: async () => { await loadSample(); app.render(); } }, 'Load the sample'))));
    } else {
      // Built out of sight and shown only if nothing newer was asked for, so a slow screen can't cover a later one.
      const view = await import(`./views/${app.view}.js`);
      const stage = h('div');
      await view.default(stage, fresh);
      if (fresh()) { fill(main, [...stage.childNodes]); onrun(); }
    }
  } catch (e) {
    console.error(e);
    if (fresh()) fill(main, h('div.empty', {}, h('h2', {}, 'This screen couldn\'t open'), h('p', {}, e.message || 'Something went wrong.'), h('button.btn', { type: 'button', onclick: () => app.render() }, 'Try again')));
  }
  clearTimeout(slow);
  if (!fresh()) return;
  working.hidden = true;
  main.classList.remove('busy');
  if (moved) { scrollTo(0, 0); document.querySelector('#nav [aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }
};

function help() {
  const d = h('dialog.box', { 'aria-labelledby': 'help-t', style: { width: 'min(42rem, calc(100vw - 2rem))' } }, h('h2', { id: 'help-t' }, 'Filtering'), h('p.soft', {}, 'The filter applies to every screen, so you can see the themes, trends or brief for just one slice.'),
    h('div.scroll', {}, h('table', {}, h('tbody', {}, HELP.map(([q, t]) => h('tr', {}, h('td.nowrap', {}, h('button.link', { type: 'button', onclick: () => { d.close(); scope.value = q; apply(); } }, q)), h('td.soft', {}, t)))))),
    h('div.row', {}, h('button.btn', { type: 'button', onclick: () => d.close() }, 'Close')));
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
}

function apply() {
  const q = scope.value.trim();
  if (q === app.q && NEEDS_ITEMS.has(app.view)) return;
  go(NEEDS_ITEMS.has(app.view) ? app.view : 'read', q);
}
let typing;
scope.addEventListener('input', () => { clearTimeout(typing); if (NEEDS_ITEMS.has(app.view)) typing = setTimeout(apply, 350); });
document.getElementById('scope-form').addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(typing); apply(); });
document.getElementById('clear').addEventListener('click', () => { scope.value = ''; go(app.view, ''); scope.focus(); });
document.getElementById('help').addEventListener('click', help);
picker.addEventListener('change', () => (picker.value === '+' ? createProject() : switchTo(picker.value)));
addEventListener('hashchange', () => app.render());
addEventListener('keydown', (e) => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !document.querySelector('dialog[open]')) { e.preventDefault(); scope.focus(); scope.select(); } });
addEventListener('beforeunload', (e) => { if (running()) e.preventDefault(); });

async function start() {
  theme.apply(theme.get());
  app.engine.onrestart = loadEngine;
  let all = [];
  try { all = await store.projects(); } catch { toast('This browser won\'t let Overheard save anything (private window?). It works, but your collection disappears when you close the tab.'); }
  let want = null;
  try { want = localStorage.getItem('overheard-project'); } catch { /* private window */ }
  await openProject(all.find((p) => p.id === want) ?? all.sort((a, b) => b.created - a.created)[0] ?? newProject('My first project'));
  if (location.hash.startsWith('#/sample')) {
    if (!app.project.batches.length) await loadSample();
    history.replaceState(null, '', '#/signals');
  }
  await app.render();
  navigator.locks?.request('overheard', { ifAvailable: true }, (lock) => { if (lock) return new Promise(() => {}); toast('Overheard is open in another tab. Use one at a time, or changes can overwrite each other.'); return null; });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('../sw.js').catch(() => {});
}
start().catch((e) => { console.error(e); main.classList.remove('busy'); fill(main, h('div.empty', {}, h('h2', {}, 'Overheard couldn\'t start'), h('p', {}, e.message), h('button.btn', { type: 'button', onclick: () => location.reload() }, 'Reload'))); });

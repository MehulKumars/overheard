// The strip above every result screen: what this search is, how it's going, and where to look next.
import { h, fill, count, day, toast, download, slug, SOURCES } from './dom.js';
import { app, go, itemCount, save, loaded } from './state.js';
import { collect, running, watchRuns } from './collect.js';
import { renameProject, deleteProject, exportProject } from './projects.js';

export const TABS = { posts: 'Posts', highlights: 'Highlights', themes: 'Themes', trends: 'Trends', compare: 'Compare', places: 'Places', brief: 'Brief' };

const FILTERS = [
  ['battery life', 'both words, in any form (charge finds charging)'], ['"battery life"', 'the exact phrase'], ['battery OR charger', 'either word'], ['-warranty', 'leave out posts with this word'], ['price*', 'words that start with price'],
  ['signal:complaint', 'only complaints. Also request, question, money, switching, workaround, praise'], ['in:keyboards', 'one community. Put a minus in front to leave it out'], ['from:hackernews', 'one platform'],
  ['score:>50', 'more than 50 points'], ['after:2026-01-01', 'since a date. after:90d counts back from today'], ['link:github.com', 'posts that link there'],
];

const el = {};

export function buildHead(root) {
  el.root = root;
  el.title = h('h1');
  el.meta = h('p.soft');
  el.progress = h('div.progress', { 'aria-live': 'polite' });
  el.tabs = h('nav.tabs', { 'aria-label': 'Results' });
  el.filter = h('input', { id: 'filter', type: 'search', placeholder: 'Filter these results', 'aria-label': 'Filter these results', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search' });
  let typing;
  const apply = () => { clearTimeout(typing); const q = el.filter.value.trim(); if (q !== app.q) go(app.view, q); };
  el.filter.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(apply, 350); });
  fill(root, h('div.wrap', {},
    h('div.row.apart.top-row', {}, h('div', {}, el.title, el.meta),
      h('div.row', {}, h('button.btn.quiet.slim', { type: 'button', onclick: () => go('add') }, 'Add more'), menu('Download', downloads), menu('More', () => [
        ['Update this search', () => go('add')], ['Rename', renameProject], ['Save a backup file', exportProject], ['Delete', async () => { if (await deleteProject()) go('home'); }],
      ]))),
    el.progress,
    h('div.bar', {}, el.tabs, h('form.find', { role: 'search', onsubmit: (e) => { e.preventDefault(); apply(); } }, el.filter, h('button.link.small', { type: 'button', onclick: help }, 'How to filter')))));
  watchRuns(() => { if (!root.hidden) drawHead(); });
}

export function drawHead() {
  const p = app.project;
  if (!p || el.root.hidden) return;
  el.title.textContent = p.name;
  const n = itemCount(p) + app.runs.filter((r) => r.state === 'running').reduce((a, r) => a + r.added, 0);
  const from = [...new Set(p.batches.map((b) => ({ file: 'files', sample: 'invented examples' }[b.source] ?? SOURCES[b.source])))].filter(Boolean);
  const last = Math.max(...p.batches.map((b) => b.at), p.created);
  el.meta.textContent = `${count(n, 'post or reply', 'posts and replies')}${from.length ? ` from ${from.join(', ').replace(/, ([^,]*)$/, ' and $1')}` : ''}, ${day(last / 1000)}`;
  if (document.activeElement !== el.filter) el.filter.value = app.q;
  fill(el.tabs, Object.entries(TABS).map(([k, t]) => h('a', { href: `#/${k}${app.q ? `?q=${encodeURIComponent(app.q)}` : ''}`, 'aria-current': k === app.view ? 'page' : null }, t, k === 'brief' && p.pins.length ? h('span', { 'aria-label': `${p.pins.length} quotes added` }, ` ${p.pins.length}`) : null)));
  drawProgress();
}

function drawProgress() {
  // Finished runs that went fine need no space. Problems stay until they're dismissed.
  const show = app.runs.filter((r) => r.state !== 'done' || r.lookup?.length || !r.added);
  fill(el.progress, show.map((r) => h('div.job', { class: r.state },
    h('p', {}, h('b', {}, r.label), h('span', {}, ` ${r.say}`)),
    r.state === 'running' ? h('button.link', { type: 'button', onclick: () => r.abort.abort(new Error('stopped')) }, 'Stop')
      : r.lookup?.length ? h('button.btn.slim', { type: 'button', onclick: () => { const ids = r.lookup; r.lookup = null; r.batch.lookup = null; app.runs = app.runs.filter((x) => x !== r); collect('reddit', {}, { ids }); } }, 'Get their text from the Reddit archive')
        : h('button.link', { type: 'button', 'aria-label': `Dismiss ${r.label}`, onclick: () => { app.runs = app.runs.filter((x) => x !== r); drawHead(); } }, 'Dismiss'),
    r.state === 'running' ? h('progress', { 'aria-label': r.label, max: 1, ...(r.done == null ? {} : { value: r.done }) }) : null)));
}

function downloads() {
  const get = (format, type) => async () => {
    if (running()) toast('Still collecting, so this is only what has arrived so far.');
    await loaded();
    const bytes = await app.engine.call('export', { q: app.q, format, scrub: false });
    download(`${slug(app.project.name)}.${format}`, new Blob([bytes], { type }));
  };
  return [['Posts with all their replies (.md)', get('md', 'text/markdown')], ['Spreadsheet (.csv)', get('csv', 'text/csv')], ['Data (.json)', get('json', 'application/json')], ['Data, one per line (.jsonl)', get('jsonl', 'application/x-ndjson')], ['Short brief with sources', () => go('brief', app.q)]];
}

/** A button that opens a short list of actions. */
function menu(label, items) {
  const list = h('div.menu-list');
  const d = h('details.menu', { ontoggle: () => { if (d.open) { fill(list, app.q && label === 'Download' ? h('p.small.soft', {}, 'Only what matches your filter') : null, items().map(([t, run]) => h('button', { type: 'button', onclick: () => { d.open = false; run(); } }, t))); } } }, h('summary.btn.quiet.slim', {}, label), list);
  document.addEventListener('click', (e) => { if (!d.contains(e.target)) d.open = false; });
  d.addEventListener('keydown', (e) => { if (e.key === 'Escape') { d.open = false; d.firstChild.focus(); } });
  return d;
}

function help() {
  const d = h('dialog.box', { 'aria-labelledby': 'help-t', style: { width: 'min(40rem, calc(100vw - 2rem))' } }, h('h2', { id: 'help-t' }, 'How to filter'), h('p.soft', {}, 'Type words, or click an example to try it. The filter applies to every tab and to downloads.'),
    h('div.scroll', {}, h('table', {}, h('tbody', {}, FILTERS.map(([q, t]) => h('tr', {}, h('td.nowrap', {}, h('button.link', { type: 'button', onclick: () => { d.close(); go(app.view, q); } }, q)), h('td.soft', {}, t)))))),
    h('div.row', {}, h('button.btn', { type: 'button', onclick: () => d.close() }, 'Close')));
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
}

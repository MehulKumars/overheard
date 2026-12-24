// The results: posts on the left, and on the right either the open conversation or an overview.
import { h, fill, marked, ago, num, count, icon, SOURCES, PENS } from '../dom.js';
import { app, ask, go, list, narrowed, loaded, save, itemCount } from '../state.js';
import { LIVE, byId } from '../sources.js';
import { host } from '../host.js';
import { collect, running, watchRuns, retryWaiting } from '../collect.js';
import { filesDialog } from '../files.js';
import { reader } from './reader.js';
import { overview } from './overview.js';

const SORTS = [['newest', 'Newest'], ['best', 'Best match'], ['discussed', 'Most replies'], ['score', 'Highest score'], ['oldest', 'Oldest']];
const DAYS = [['', 'Any date'], ['7', 'Past week'], ['30', 'Past month'], ['90', 'Past 3 months'], ['365', 'Past year']];

let live = null;
watchRuns(() => live?.progress());
// Posts that were waiting for the Reddit archive arrive by themselves once it answers.
setInterval(() => { if (app.view === 'results' && document.visibilityState === 'visible') retryWaiting(); }, 310000);

export default async function view(stage) {
  await loaded();
  const p = app.project;
  const rows = h('ol.rows');
  const foot = h('div.foot');
  const notes = h('div.notes', { 'aria-live': 'polite' });
  const bar = h('div.narrow');
  const chips = h('div.chips');
  const detail = h('section.detail', { 'aria-label': 'Details', tabindex: '-1' });
  const side = h('section.side', { 'aria-label': 'Posts' }, h('h1.sr', {}, `Posts: ${p.name}`), h('div.side-head', {}, bar, chips, notes), rows, foot);
  const switcher = h('nav.switcher', { 'aria-label': 'View' }, h('a', { href: '#/results' }, 'Posts'), h('a', { href: '#/results/overview' }, 'Overview'));
  const root = h('div.results', {}, switcher, side, detail);
  let turn = 0;
  let listed = 0;
  let detailTurn = 0;
  let lastDraw = 0;
  let wasRunning = running();
  let drawing = false;
  let again = false;
  let cost = 0;

  const select = (label, options, key) => h('select', { 'aria-label': label, class: list[key] && key !== 'sort' ? 'on' : '', onchange: (e) => narrow({ [key]: e.target.value }) }, options.map(([v, t]) => h('option', { value: v, selected: v === list[key] }, t)));

  const filter = h('input', { id: 'filter', type: 'search', placeholder: 'Filter these posts', 'aria-label': 'Filter these posts', autocomplete: 'off', spellcheck: 'false' });
  let typing;
  filter.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => narrow({ words: filter.value.trim() }), 350); });

  /** Change how the list is narrowed. The overview follows. */
  async function narrow(change) {
    Object.assign(list, change, { shown: 40 });
    if (document.activeElement !== filter) filter.value = list.words;
    side.scrollTop = 0;
    if (app.arg === 'overview') go('results');
    await Promise.all([draw(), app.arg && app.arg !== 'overview' ? null : showDetail()]);
  }

  async function draw() {
    const mine = ++turn;
    const [r, all] = await Promise.all([ask('rows', { q: narrowed(false), src: list.src, sort: list.sort, by: list.by, limit: list.shown }), ask('rows', { limit: 1 })]);
    if (mine !== turn) return;
    lastDraw = Date.now();
    listed = r.total;
    const total = r.sources.reduce((n, [, x]) => n + x, 0);
    fill(bar,
      LIVE.length < 2 && r.sources.length < 2 ? null : h('select', { 'aria-label': 'Platform', class: list.src ? 'on' : '', onchange: (e) => narrow({ src: e.target.value }) }, h('option', { value: '', selected: !list.src }, `All platforms (${num(total)})`), r.sources.map(([s, n]) => h('option', { value: s, selected: s === list.src }, `${SOURCES[s] ?? s} (${num(n)})`))),
      select('Order', SORTS, 'sort'), select('Date', DAYS, 'days'));
    fill(chips, list.by ? h('button.chip', { type: 'button', onclick: () => narrow({ by: 0 }) }, 'One account', icon('close')) : null, list.cat ? h('button.chip', { type: 'button', onclick: () => narrow({ cat: '' }) }, PENS[list.cat].name, icon('close')) : null, list.words && document.activeElement !== filter ? h('button.chip', { type: 'button', onclick: () => { filter.value = ''; narrow({ words: '' }); } }, list.words.replace(/^in:/, '').replaceAll('"', ''), icon('close')) : null);
    fill(rows, r.items.map(row));
    mark();
    const left = r.total - r.items.length;
    fill(foot,
      left > 0 ? h('button.btn.plain', { type: 'button', onclick: () => { list.shown += 60; draw(); } }, `Show ${num(Math.min(60, left))} more`) : null,
      !r.total ? nothing(all.total) : null,
      // The strict view hides posts that only share words with the search. Say so, and let people look.
      p.about && !r.loose && r.more && !left && !running() ? h('p', {}, `${count(r.more, 'other post')} ${r.more === 1 ? 'has' : 'have'} the same words but ${r.more === 1 ? 'doesn\'t' : 'don\'t'} mention ${p.name}. `, h('button.link', { type: 'button', onclick: () => reach('related') }, r.more === 1 ? 'Show it' : 'Show them')) : null,
      p.about && p.reach === 'related' ? h('p', {}, 'Loosely related posts are included. ', h('button.link', { type: 'button', onclick: () => reach('') }, 'Hide them')) : null,
      p.about && !p.reach && r.loose && r.total && !running() ? h('p', {}, `Nobody wrote “${p.name}” word for word, so these are the closest posts.`) : null);
    app.changed();
  }

  async function reach(to) { p.reach = to; await save(); await Promise.all([draw(), app.arg ? null : showDetail()]); }

  function row(c) {
    const title = c.title?.length ? c.title : null;
    return h('li', {}, h('a', { href: `#/results/${encodeURIComponent(c.id)}`, 'data-id': c.id },
      h('span.meta', {}, h('span', {}, c.src !== 'bluesky' && c.src !== 'appstore' && c.community && c.community !== SOURCES[c.src] ? c.community : SOURCES[c.src]), h('time', {}, ago(c.when * 1000))),
      title ? h('span.title', {}, marked(title)) : null,
      c.text?.length ? h('span.text', { class: title ? '' : 'alone' }, marked(c.text)) : null,
      (c.replies > 0 && c.src !== 'appstore') || c.copies ? h('span.meta.under', {}, c.replies > 0 ? h('span', {}, count(c.replies, 'reply', 'replies')) : null, c.copies ? h('span', {}, `posted ${num(c.copies + 1)} times`) : null) : null),
      c.same ? h('button.link.same', { type: 'button', onclick: () => narrow({ by: c.by }) }, `${num(c.same)} more from this account`) : null);
  }

  function nothing(all) {
    if (running()) return h('p.hint', {}, 'Posts appear here as soon as they arrive.');
    if (all) return h('div.hollow', {}, h('p', {}, 'No posts fit those choices.'), h('button.btn.plain', { type: 'button', onclick: () => { filter.value = ''; narrow({ src: '', days: '', words: '', cat: '', by: 0 }); } }, 'Show everything'));
    if (!host.reddit && p.batches.some((b) => b.waiting) && !itemCount(p)) return h('div.hollow', {}, h('h2', {}, 'Waiting for Reddit'), h('p', {}, 'This search is saved. Its posts appear here once the archive is back.'));
    return h('div.hollow', {}, h('h2', {}, p.about ? `Nobody mentions ${p.name}` : 'Nothing here'), h('p', {}, p.about ? 'Check the spelling, try a shorter name, or look further back.' : 'This search is empty.'), h('button.btn.plain', { type: 'button', onclick: () => go('home') }, 'Change the search'));
  }

  function mark() { for (const a of rows.querySelectorAll('a')) if (a.dataset.id === app.arg) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); }

  function drawNotes() {
    const going = app.runs.filter((r) => r.state === 'running');
    const troubled = app.runs.filter((r) => (r.state === 'failed' || r.state === 'stopped' || r.note || r.lookup?.length) && !r.hidden);
    const done = going.length ? app.runs.reduce((n, r) => n + (r.state === 'running' ? r.done ?? 0.1 : 1), 0) / app.runs.length : 0;
    fill(notes,
      going.length ? h('div.going', {}, h('p', {}, going.length === 1 ? `${going[0].label}: ${going[0].say}` : `Searching ${going.map((r) => r.label).join(', ')}`), h('button.link', { type: 'button', onclick: () => { for (const r of going) r.abort.abort(new Error('stopped')); } }, 'Stop'), h('progress', { max: 1, value: done, 'aria-label': 'Search progress' })) : null,
      troubled.map((r) => {
        const src = byId[r.source];
        const recipe = r.state === 'failed' && r.batch.recipe;
        const links = recipe && src?.links ? src.links(recipe) : recipe && src?.link ? [{ text: recipe.whole ? `Open it on ${src.name}` : `Search on ${src.name}`, href: src.link(recipe) }] : [];
        return h('div.trouble', {}, h('p', {}, r.note && r.state === 'done' ? r.note : r.say, links.map((l, i) => [i ? ', ' : ' ', h('a', { href: l.href, target: '_blank', rel: 'noopener noreferrer' }, l.text)]), r.code === 'down' ? [' or ', h('button.link', { type: 'button', onclick: () => filesDialog(true) }, 'add a thread you\'ve saved')] : null, r.lookup?.length ? [' ', h('button.link', { type: 'button', onclick: () => { const ids = r.lookup; r.lookup = null; r.batch.lookup = null; r.hidden = true; collect('reddit', {}, { ids }); } }, 'Get their text from the Reddit archive')] : null),
          h('button.shut', { type: 'button', 'aria-label': 'Dismiss', onclick: () => { r.hidden = true; drawNotes(); } }, icon('close')));
      }));
  }

  async function showDetail() {
    const mine = ++detailTurn;
    const id = app.arg;
    const fresh = () => mine === detailTurn && live === api;
    root.dataset.show = id ? 'detail' : 'list';
    root.dataset.reading = id && id !== 'overview' ? 'yes' : 'no';
    for (const [i, a] of [...switcher.children].entries()) a.setAttribute('aria-current', String((i === 1) === (id === 'overview')));
    mark();
    const stage2 = h('div');
    if (id && id !== 'overview') await reader(detail, id, fresh); else { await overview(stage2, fresh, narrow); if (fresh()) fill(detail, [...stage2.childNodes]); }
  }

  const api = {
    project: p,
    async show() { await showDetail(); detail.scrollTop = 0; if (matchMedia('(max-width: 56rem)').matches) scrollTo(0, 0); },
    refresh: () => Promise.all([draw(), showDetail()]),
    focusFilter: () => { filter.focus(); filter.select(); },
    listed: () => listed,
    progress() {
      if (live !== api || app.project !== p) return;
      drawNotes();
      const busy = running();
      const finished = wasRunning && !busy;
      wasRunning = busy;
      // Fresh posts slide in while the top of the list is showing, never under someone reading further down.
      const refresh = async () => {
        drawing = true;
        const began = Date.now();
        try { await draw(); if (!app.arg || app.arg === 'overview') await showDetail(); } finally { drawing = false; cost = Date.now() - began; }
        // Something may have arrived, or everything may have finished, while this was drawing.
        if (!running() && again) { again = false; refresh(); }
      };
      if (finished) { if (drawing) again = true; else refresh(); return; }
      const arrived = itemCount(p) + app.runs.reduce((n, r) => n + r.added, 0);
      // The first posts show at once. After that, the bigger the collection, the longer between refreshes.
      if (!drawing && arrived && side.scrollTop < 200 && Date.now() - lastDraw > (listed ? Math.max(2500, cost * 8) : 0)) refresh();
    },
  };
  live = api;
  side.querySelector('.side-head').insertBefore(h('div.filter', {}, icon('search'), filter), chips);
  filter.value = list.words;

  // Arrow keys move through the posts, as in a mail app.
  root.addEventListener('keydown', (e) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !rows.contains(document.activeElement)) return;
    const all = [...rows.querySelectorAll('a')];
    const next = all[all.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1)];
    if (next) { e.preventDefault(); next.focus(); }
  });

  retryWaiting();
  drawNotes();
  await draw();
  fill(stage, root);
  showDetail().catch((e) => { console.error(e); fill(detail, h('div.hollow', {}, h('p', {}, e.message))); });
  return api;
}

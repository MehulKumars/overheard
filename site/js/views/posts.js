import { h, fill, count, num, PENS, SOURCES } from '../dom.js';
import { app, go, withPart, partOf } from '../state.js';
import { pager, empty, noteList } from '../quote.js';

const state = { show: '', sort: 'relevance', open: false };

export default async function view(el, fresh) {
  const q = app.q;
  // Without a filter, list posts with their replies tucked inside. With one, a match can be anywhere.
  const chosen = /(^|\s)is:/.test(q) ? 'all' : state.show || (q ? 'all' : 'post');
  const scoped = (kind) => (kind === 'all' ? q : `${q} is:${kind}`.trim());
  const o = await app.engine.call('overview');
  let kind = chosen;
  const load = (offset) => app.engine.call('search', { q: scoped(kind), sort: state.sort, offset, limit: 30 });
  let r = await load(0);
  // Transcripts and exports can hold no posts at all, so fall back to whatever there is.
  if (!r.total && kind === 'post' && !state.show) { kind = 'all'; r = await load(0); }
  if (!fresh()) return;
  const show = (k, t) => h('button', { type: 'button', 'aria-pressed': String(kind === k), onclick: () => { state.show = k; app.render(); } }, t);
  const part = (key, label, options) => h('div.field', {}, h('label', { for: `f-${key}` }, label), h('select', { id: `f-${key}`, onchange: (e) => go('posts', withPart(app.q, key, e.target.value)) }, h('option', { value: '' }, 'any'), options.map(([v, t]) => h('option', { value: v, selected: partOf(q, key) === v }, t))));
  fill(el, h('div.stack', {},
    h('div.row.apart', {},
      h('div.switch.small', { role: 'group', 'aria-label': 'Show' }, show('post', 'Posts'), show('comment', 'Replies'), show('all', 'Both')),
      h('div.quiet', {}, h('select', { 'aria-label': 'Order', onchange: (e) => { state.sort = e.target.value; app.render(); } }, [['relevance', q ? 'Best match first' : 'Highest scored first'], ['newest', 'Newest first'], ['oldest', 'Oldest first'], ['discussed', 'Most discussed first'], ...(q ? [['score', 'Highest scored first']] : [])].map(([v, t]) => h('option', { value: v, selected: v === state.sort }, t))))),
    h('details', { open: state.open, ontoggle: (e) => { state.open = e.target.open; } }, h('summary.small', {}, `${count(r.total, { post: 'post', comment: 'reply', all: 'result' }[kind], { post: 'posts', comment: 'replies', all: 'results' }[kind])} from ${count(r.voices, 'person', 'people')}. Narrow it down`),
      h('div.grid', {},
        part('signal', 'What they say', Object.entries(PENS).map(([k, p]) => [k, p.name])),
        o.sources.length > 1 ? part('from', 'Platform', o.sources.map(([s, n]) => [s, `${SOURCES[s] ?? s} (${num(n)})`])) : null,
        part('after', 'Since', [['30d', 'last 30 days'], ['90d', 'last 90 days'], ['1y', 'last year'], ['2y', 'last 2 years']]),
        part('score', 'Score', [['>5', 'more than 5'], ['>20', 'more than 20'], ['>100', 'more than 100']]))),
    noteList(r.notes),
    r.total ? pager(r, load, { where: true }) : empty('Nothing matches that', 'Remove a word, or search for the start of one with a star, like price*.', h('button.btn.quiet', { type: 'button', onclick: () => { state.show = ''; go('posts'); } }, 'Clear the filter'))));
}

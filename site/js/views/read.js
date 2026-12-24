import { h, fill, count, PENS, SOURCES } from '../dom.js';
import { app, go, withPart, partOf } from '../state.js';
import { pager, empty, noteList } from '../quote.js';

let sort = 'relevance';

export default async function view(el, fresh) {
  const q = app.q;
  const load = (offset) => app.engine.call('search', { q, sort, offset, limit: 30 });
  const [r, o] = [await load(0), await app.engine.call('overview')];
  if (!fresh()) return;
  const part = (key, label, options) => h('div.field', {}, h('label', { for: `f-${key}` }, label), h('select', { id: `f-${key}`, onchange: (e) => go('read', withPart(app.q, key, e.target.value)) }, h('option', { value: '' }, 'any'), options.map(([v, t]) => h('option', { value: v, selected: partOf(q, key) === v }, t))));
  fill(el,
    h('header', {}, h('h1', {}, 'Read'), h('p.soft', {}, `${count(r.total, 'item')} from ${count(r.voices, 'person', 'people')}${q ? ' match your filter' : ''}.`)),
    h('div.stack', {},
      h('div.grid.tight', {},
        h('div.field', {}, h('label', { for: 'f-sort' }, 'Order'), h('select', { id: 'f-sort', onchange: (e) => { sort = e.target.value; app.render(); } }, [['relevance', q ? 'best match' : 'highest scored'], ['newest', 'newest'], ['oldest', 'oldest'], ['score', 'highest scored'], ['discussed', 'most discussed']].filter(([v]) => q || v !== 'score').map(([v, t]) => h('option', { value: v, selected: v === sort }, t)))),
        part('signal', 'Signal', Object.entries(PENS).map(([k, p]) => [k, p.name])),
        part('is', 'Kind', [['post', 'posts'], ['comment', 'comments'], ['answer', 'answers'], ['transcript', 'transcripts'], ...(o.copies ? [['copy', `repeats (${o.copies})`]] : [])]),
        part('from', 'Source', o.sources.map(([s, n]) => [s, `${SOURCES[s] ?? s} (${n})`])),
        part('after', 'Since', [['30d', 'last 30 days'], ['90d', 'last 90 days'], ['1y', 'last year'], ['2y', 'last 2 years']])),
      noteList(r.notes),
      r.total ? pager(r, load) : empty('Nothing matches that', 'Remove a word or a filter, or search for the start of a word with a star, like price*.', h('button.btn.quiet', { type: 'button', onclick: () => go('read', '') }, 'Clear the filter'))));
}

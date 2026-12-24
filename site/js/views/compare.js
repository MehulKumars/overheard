import { h, fill, num, count, marked, PENS } from '../dom.js';
import { app, save } from '../state.js';
import { quoteCard, noteList, empty } from '../quote.js';

export default async function view(el, fresh) {
  const names = app.project.names;
  const r = names.length ? await app.engine.call('compare', { q: app.q, names }) : null;
  if (!fresh()) return;
  const slots = [0, 1, 2, 3];
  const form = h('form.sheet.stack', { onsubmit: async (e) => { e.preventDefault(); app.project.names = slots.map((i) => document.getElementById(`c-${i}`).value.trim()).filter(Boolean); await save(); app.render(); } },
    h('div.grid.tight', {}, slots.map((i) => h('div.field', {}, h('label', { for: `c-${i}` }, `Name ${i + 1}`), h('input', { id: `c-${i}`, type: 'text', value: names[i] ?? '', autocomplete: 'off' })))),
    h('div.row', {}, h('button.btn.slim', {}, 'Compare'), h('span.small.soft', {}, 'Separate spellings with a bar, like Obsidian | obsidian.md')));
  const top = (row) => row.signals.filter(([c]) => c !== 'question').sort((a, b) => b[1] - a[1])[0];
  const list = (title, items) => h('div.stack', { style: { gap: '.5rem' } }, h('h3', {}, title), items.length ? h('div.quotes', {}, items.map((q) => quoteCard(q, { title: false }))) : h('p.soft', {}, 'Nothing clear either way.'));
  const moves = r?.moves.filter((m) => m.from && m.to) ?? [];
  const oneSided = r?.moves.filter((m) => !(m.from && m.to)) ?? [];
  const found = r?.rows.some((x) => x.items);
  fill(el,
    h('header', {}, h('h1', {}, 'Compare'), h('p.soft', {}, 'Put products, places or ideas side by side and see what people say about each.')),
    h('div.stack.wide', {}, form, noteList(r?.notes),
      !r ? null : !found ? empty('None of those names come up', 'Check the spelling, or collect posts that mention them.') : [
        h('section.stack', {}, h('div.scroll', {}, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th.num', {}, 'People'), h('th.num', {}, 'Items'), h('th.num', {}, 'Positive'), h('th.num', {}, 'Negative'), h('th', {}, 'Mostly about'))),
          h('tbody', {}, r.rows.map((x) => { const t = top(x); return h('tr', {}, h('td', {}, h('b', {}, x.name)), h('td.num', {}, num(x.voices)), h('td.num', {}, num(x.items)), h('td.num', {}, num(x.positive)), h('td.num', {}, num(x.negative)), h('td', {}, t?.[1] ? h('mark', { class: t[0] }, PENS[t[0]].name.toLowerCase()) : '')); })))),
        h('p.small.soft', {}, 'Positive and negative count sentences that mention the name, judged by the words around it. Treat small differences as noise.')),
        moves.length || oneSided.length ? h('section.stack', {}, h('h2', {}, 'Who moved where'), h('div.quotes', {}, [...moves, ...oneSided].slice(0, 8).map((m) => h('div.quote', {}, h('p', {}, h('b', {}, m.from && m.to ? `${m.from} to ${m.to}` : m.from ? `Left ${m.from}` : `Moved to ${m.to}`), `: ${count(m.voices, 'person', 'people')}`), m.quote ? h('p.said', {}, marked(m.quote.text)) : null)))) : null,
        r.rows.filter((x) => x.items).map((x) => h('section.stack', {}, h('h2', {}, x.name), h('div.split', {}, list('What people like', x.good), list('What people don\'t', x.bad)))),
        r.both.length ? h('section.stack', {}, h('h2', {}, `Mentioned together ${r.together === 1 ? 'once' : `${num(r.together)} times`}`), h('div.quotes', {}, r.both.map((q) => quoteCard(q, { title: false })))) : null,
      ]));
}

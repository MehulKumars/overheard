import { h, fill, count } from '../dom.js';
import { app, go } from '../state.js';
import { lines } from '../charts.js';
import { noteList, empty } from '../quote.js';

const extra = ['', '', ''];

export default async function view(el, fresh) {
  const against = extra.map((x) => x.trim()).filter(Boolean);
  const r = await app.engine.call('trends', { q: app.q, against, mute: app.project.mute });
  if (!fresh()) return;
  const table = (rows, title, none) => h('section.stack', {}, h('h2', {}, title), rows.length ? h('div.scroll', {}, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Phrase'), h('th.num', {}, 'Before'), h('th.num', {}, 'Lately'))), h('tbody', {}, rows.map((x) => h('tr', {}, h('td', {}, h('button.link', { type: 'button', style: { padding: 0 }, onclick: () => go('posts', `${app.q} "${x.label}"`.trim()) }, x.label)), h('td.num', {}, `${x.before.toFixed(1)}%`), h('td.num', {}, `${x.recent.toFixed(1)}%`)))))) : h('p.soft', {}, none));
  fill(el,
    h('p.lead.soft', {}, 'When people talked about this, and which phrases are gaining or losing ground.'),
    h('div.stack.wide', {}, noteList(r.notes),
      r.series.length ? [
        h('section.stack', {},
          h('div.sheet.stack', {}, h('h2', {}, `Posts and replies per ${r.unit}`), lines(r)),
          h('details', { open: against.length > 0 }, h('summary', {}, 'Compare words on the chart'), h('form.stack', { onsubmit: (e) => { e.preventDefault(); extra.forEach((_, i) => { extra[i] = document.getElementById(`t-${i}`).value; }); app.render(); } },
            h('div.grid.tight', {}, extra.map((v, i) => h('div.field', {}, h('label', { for: `t-${i}` }, ['Compare with', 'And with', 'And with'][i]), h('input', { id: `t-${i}`, type: 'text', value: v, placeholder: ['price OR pricing', '"offline mode"', 'signal:complaint'][i] })))),
            h('div.row', {}, h('button.btn.quiet.slim', {}, 'Update chart')))),
          h('p.small.soft', {}, `How much was collected shapes this chart too: a source that only returned its newest posts will look like a spike.${r.undated ? ` ${count(r.undated, 'item')} without a date ${r.undated === 1 ? 'is' : 'are'} left out.` : ''}`)),
        h('div.split', {}, table(r.rising, 'Rising', 'Nothing stands out. Rising phrases need at least a few dozen dated items.'), table(r.fading, 'Fading', 'Nothing stands out.')),
        r.rising.length || r.fading.length ? h('p.small.soft', {}, `“Lately” is the last quarter of the period, from ${new Date(r.split * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}. Percentages are the share of items using the phrase.`) : null,
      ] : empty('No dates to chart', 'These items don\'t carry dates, so there\'s nothing to put on a timeline.')));
}

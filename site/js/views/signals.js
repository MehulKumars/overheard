import { h, fill, count, num, PENS } from '../dom.js';
import { app } from '../state.js';
import { pager, noteList, empty } from '../quote.js';

let cat = 'complaint';

export default async function view(el, fresh) {
  const load = (offset) => app.engine.call('signals', { q: app.q, cat, offset, limit: 30 });
  const r = await load(0);
  if (!fresh()) return;
  const list = h('div', { id: 'signal-quotes' });
  const heading = h('h2', { 'aria-live': 'polite' });
  const about = h('p.soft', { style: { 'margin-top': '-.75rem' } });
  const draw = (x) => {
    heading.textContent = PENS[cat].name;
    about.textContent = `${PENS[cat].about}.`;
    fill(list, x.quotes.total ? pager({ items: x.quotes.items, total: x.quotes.total }, async (o) => (await load(o)).quotes, { title: false }) : empty(`No ${PENS[cat].name.toLowerCase()} found here`, 'Phrases are matched in English. Try a wider filter, or read the posts directly.'));
  };
  const pens = h('div.pens', { role: 'group', 'aria-label': 'Kinds of statement' }, r.summary.map((s) => h(`button.pen.pen-${s.cat}`, { type: 'button', 'aria-pressed': String(s.cat === cat), 'aria-controls': 'signal-quotes', onclick: async (e) => {
    cat = s.cat;
    for (const b of pens.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
    list.classList.add('busy');
    const x = await load(0);
    list.classList.remove('busy');
    if (cat === s.cat) draw(x);
  } }, h('span', {}, PENS[s.cat].name), h('b', {}, num(s.voices)), h('small', {}, s.voices === 1 ? 'person' : 'people'))));
  fill(el,
    h('header', {}, h('h1', {}, 'Signals'), h('p.soft', {}, `Seven kinds of statement, marked across ${count(r.scope, 'item')}. Each number counts people, so one loud voice counts once.`)),
    h('div.stack', {}, noteList(r.notes), pens, heading, about, list,
      h('details', {}, h('summary', {}, 'How these are found'), h('p.soft', {}, 'Overheard looks for nearly 200 patterns of English phrases, such as “I wish it had”, “switched from” and “keeps crashing”, and highlights the one it matched so you can judge for yourself. It doesn\'t understand sarcasm, and it misses things people say in unusual ways. Quotes are ranked by how direct the phrase is and how many people voted for the post.'))));
  draw(r);
}

import { h, fill, count, num, marked, PENS } from '../dom.js';
import { app, go, save } from '../state.js';
import { quoteCard, noteList, empty } from '../quote.js';

export default async function view(el, fresh) {
  const mute = app.project.mute;
  const r = await app.engine.call('themes', { q: app.q, mute, limit: 40 });
  if (!fresh()) return;
  const hide = async (label) => { mute.push(label); await save(); app.render(); };
  const strip = (t) => {
    const have = t.signals.filter(([, n]) => n);
    return have.length ? h('div.strip', { role: 'img', 'aria-label': have.map(([c, n]) => `${PENS[c].name} ${n}`).join(', '), title: have.map(([c, n]) => `${PENS[c].name} ${n}`).join(', ') }, have.map(([c, n]) => h(`i.pen-${c}`, { style: { flex: n } }))) : null;
  };
  fill(el,
    h('header', {}, h('h1', {}, 'Themes'), h('p.soft', {}, `Phrases that different people keep using, across ${count(r.scope, 'item')}. Hide the ones that don't help and the list closes up.`)),
    h('div.stack', {}, noteList(r.notes),
      r.themes.length ? h('div.legend', { 'aria-hidden': 'true' }, Object.entries(PENS).map(([k, p]) => h(`span.pen-${k}`, {}, h('i', { style: { background: 'var(--bar)', height: '.5rem' } }), p.name))) : null,
      r.themes.length ? h('div.quotes', {}, r.themes.map((t) => {
        const more = h('div.quotes', { hidden: true, style: { 'grid-column': '1 / -1' } });
        const toggle = t.quotes.length > 1 && h('button.link', { type: 'button', 'aria-expanded': 'false', onclick: (e) => { const open = more.hidden; if (open && !more.childElementCount) more.append(...t.quotes.map((x) => quoteCard(x, { title: false }))); more.hidden = !open; e.currentTarget.setAttribute('aria-expanded', String(open)); } }, 'Quotes');
        return h('div.theme', {},
          h('div', {}, h('h2', {}, t.label), h('p.small.soft', {}, `${count(t.voices, 'person', 'people')}, ${count(t.items, 'item')}`), strip(t)),
          h('p.said', {}, marked(t.quotes[0]?.text)),
          h('div.row', { style: { 'align-self': 'start' } }, toggle, h('button.link', { type: 'button', onclick: () => go('read', `${app.q} "${t.label}"`.trim()) }, 'Read all'), h('button.link', { type: 'button', 'aria-label': `Hide ${t.label}`, onclick: () => hide(t.label) }, 'Hide')), more);
      })) : empty('Not enough to go on yet', 'Themes appear once a few people use the same phrase. Collect more, or widen your filter.'),
      mute.length ? h('p.small.soft', {}, `${num(mute.length)} hidden: ${mute.join(', ')}. `, h('button.link', { type: 'button', onclick: async () => { app.project.mute = []; await save(); app.render(); } }, 'Show them again')) : null));
}

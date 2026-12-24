import { h, fill, num, count, day, PENS, SOURCES } from '../dom.js';
import { app, go } from '../state.js';
import { noteList } from '../quote.js';

export default async function view(el, fresh) {
  const [c, l] = [await app.engine.call('communities', { q: app.q, limit: 60 }), await app.engine.call('links', { q: app.q, limit: 60 })];
  if (!fresh()) return;
  const top = (x) => x.signals.filter(([k]) => k !== 'question').sort((a, b) => b[1] - a[1])[0];
  const scope = (name) => `in:${name.replace(/\s.*$/, '')}`;
  fill(el,
    h('header', {}, h('h1', {}, 'Places and links'), h('p.soft', {}, 'Where these conversations happened, and what people pointed each other to.')),
    h('div.stack.wide', {}, noteList(c.notes),
      h('section.stack', {}, h('h2', {}, count(c.total, 'community', 'communities')),
        h('div.scroll', {}, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Community'), h('th.num', {}, 'Items'), h('th.num', {}, 'People'), h('th.num', {}, 'Typical score'), h('th', {}, 'Mostly'), h('th', {}, 'Shares people with'), h('th', {}, 'Latest'))),
          h('tbody', {}, c.communities.map((x) => { const t = top(x); return h('tr', {}, h('td', {}, h('button.link', { type: 'button', style: { padding: 0, 'text-align': 'left' }, onclick: () => go('read', `${app.q} ${scope(x.name)}`.trim()) }, x.name || SOURCES[x.src])), h('td.num', {}, num(x.items)), h('td.num', {}, num(x.voices)), h('td.num', {}, num(x.median)), h('td', {}, t?.[1] ? h('mark', { class: t[0] }, PENS[t[0]].name.toLowerCase()) : ''), h('td', {}, x.shared ? `${x.shared.name} (${x.shared.voices})` : ''), h('td.nowrap', {}, x.last ? day(x.last) : '')); }))))),
      h('section.stack', {}, h('h2', {}, 'Sites and tools people link to'),
        l.sites.length ? h('div.scroll', {}, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Site'), h('th.num', {}, 'People'), h('th.num', {}, 'Items'), h('th', {}, 'Most shared page'))),
          h('tbody', {}, l.sites.map((s) => h('tr', {}, h('td', {}, h('button.link', { type: 'button', style: { padding: 0, 'text-align': 'left' }, onclick: () => go('read', `${app.q} link:${s.name}`.trim()) }, s.name)), h('td.num', {}, num(s.voices)), h('td.num', {}, num(s.items)), h('td', { style: { 'overflow-wrap': 'anywhere' } }, h('a', { href: s.top, target: '_blank', rel: 'noopener noreferrer nofollow' }, s.top.replace(/^https?:\/\/(www\.)?/, '').slice(0, 70)))))))) : h('p.soft', {}, 'Nobody in this selection linked to an outside site.'))));
}

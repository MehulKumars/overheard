// A quote, and the thread it came from.
import { h, fill, marked, day, num, count, PENS, SOURCES, toast } from './dom.js';
import { app, pinned, togglePin } from './state.js';

export function quoteCard(c, { title = true } = {}) {
  const pin = h('button.link', { type: 'button', 'aria-pressed': String(pinned(c.id)), onclick: () => {
    const on = togglePin(c, c.plain ?? '');
    label(on);
    toast(on ? 'Added to your brief.' : 'Removed from your brief.');
  } });
  const label = (on) => { pin.textContent = on ? 'In brief' : 'Add to brief'; pin.setAttribute('aria-pressed', String(on)); };
  label(pinned(c.id));
  const hasTitle = title && c.title?.length;
  return h('article.quote', {},
    hasTitle ? h('h2', {}, marked(c.title)) : null,
    c.text?.length ? h('p.said', {}, marked(c.text)) : null,
    h('div.foot', {},
      h('span', {}, c.community || SOURCES[c.src]),
      c.created > 0 && h('span', {}, day(c.created)),
      c.score !== 0 && h('span', {}, count(c.score, 'point')),
      c.replies > 0 && h('span', {}, count(c.replies, 'reply', 'replies')),
      c.copies > 0 && h('span', { title: 'Nearly identical posts, folded into this one' }, `posted ${num(c.copies + 1)} times`),
      c.suspicious && h('span', { style: { color: 'var(--bad)' } }, 'Contains instructions aimed at AI tools'),
      c.signals?.length > 0 && h('span.dots', { title: c.signals.map((s) => PENS[s].name).join(', ') }, c.signals.map((s) => h(`i.pen-${s}`)), h('span.sr', {}, c.signals.map((s) => PENS[s].name).join(', '))),
      h('span.end', {}, pin, h('button.link', { type: 'button', onclick: () => openThread(c.id) }, c.kind === 'transcript' ? 'Whole transcript' : 'Whole thread'), safeLink(c.url))));
}

function safeLink(url) {
  return /^https?:\/\//.test(url ?? '') ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer nofollow' }, 'Original') : null;
}

export async function openThread(id) {
  const body = h('div', { 'aria-busy': 'true' });
  const heading = h('h2', { id: 'th', tabindex: '-1' }, 'Loading thread');
  const d = h('dialog.panel', { 'aria-labelledby': 'th' }, h('div.head', {}, heading, h('button.btn.quiet.slim', { type: 'button', onclick: () => d.close() }, 'Close')), body);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  document.body.append(d);
  d.showModal();
  try {
    const t = await app.engine.call('thread', { id, q: app.q });
    heading.textContent = t.heading || 'Thread';
    fill(body, t.items.map((c) => h('div.reply', { class: c.focus ? 'focus' : '', style: { '--depth': c.depth } },
      c.title.length > 0 && c.depth === 0 && t.items.length > 1 ? null : c.title.length ? h('p.said', {}, h('b', {}, marked(c.title))) : null,
      c.text.length ? h('p.said', {}, marked(c.text)) : null,
      h('div.row.small.soft', {}, [c.kind === 'transcript' ? null : count(c.score, 'point'), c.created ? day(c.created) : null].filter(Boolean).map((x) => h('span', {}, x)), safeLink(c.url)))));
    body.removeAttribute('aria-busy');
    body.querySelector('.focus')?.scrollIntoView({ block: 'center' });
  } catch (e) { fill(body, h('p.note.bad', {}, e.message)); }
}

/** A list with a "Show more" button. `load(offset)` returns {items, total}. */
export function pager(first, load, options) {
  const box = h('div.quotes');
  const more = h('button.btn.quiet', { type: 'button' });
  let shown = 0;
  const show = (r) => {
    for (const c of r.items) box.append(quoteCard(c, options));
    shown += r.items.length;
    more.hidden = shown >= r.total || !r.items.length;
    more.textContent = `Show ${Math.min(30, r.total - shown)} more`;
  };
  show(first);
  more.onclick = async () => { more.disabled = true; try { show(await load(shown)); } finally { more.disabled = false; } };
  return h('div.stack', {}, box, more);
}

export function empty(title, text, ...actions) { return h('div.empty', {}, h('h2', {}, title), h('p', {}, text), h('div.row', {}, actions)); }
export const noteList = (notes) => (notes ?? []).map((n) => h('p.note', {}, n));

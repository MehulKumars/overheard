// A post, a quote, and the conversation around it.
import { h, fill, marked, day, num, count, SOURCES, toast } from './dom.js';
import { app, pinned, togglePin } from './state.js';

const safeLink = (url) => (/^https?:\/\//.test(url ?? '') ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer nofollow' }, 'Original') : null);

/**
 * One item in a list. Posts open in place to show every reply.
 * `where` adds the thread's title above a comment, so it makes sense on its own.
 */
export function quoteCard(c, { title = true, where = false } = {}) {
  const pin = h('button.link', { type: 'button', onclick: () => { const on = togglePin(c, c.plain ?? ''); label(on); toast(on ? 'Added to your brief.' : 'Removed from your brief.'); } });
  const label = (on) => { pin.textContent = on ? 'In brief' : 'Add to brief'; pin.setAttribute('aria-pressed', String(on)); };
  label(pinned(c.id));
  const text = h('div', {}, c.text?.length ? h('p.said', {}, marked(c.text)) : null);
  const replies = h('div.replies', { hidden: true });
  const open = c.kind === 'post' && c.have > 0
    ? h('button.btn.quiet.slim', { type: 'button', 'aria-expanded': 'false', onclick: async (e) => {
      const b = e.currentTarget;
      if (replies.hidden && !replies.childElementCount) {
        b.disabled = true;
        try {
          const t = await app.engine.call('thread', { id: c.id, q: app.q });
          const [first, ...rest] = t.items;
          if (first?.id === c.id && first.text.length) fill(text, h('p.said.full', {}, marked(first.text)));
          fill(replies, tree(rest));
        } catch (err) { fill(replies, h('p.note.bad', {}, err.message)); }
        b.disabled = false;
      }
      replies.hidden = !replies.hidden;
      b.setAttribute('aria-expanded', String(!replies.hidden));
      b.textContent = replies.hidden ? `Show ${count(c.have, 'reply', 'replies')}` : 'Hide replies';
    } }, `Show ${count(c.have, 'reply', 'replies')}`)
    : c.kind !== 'post' ? h('button.link', { type: 'button', onclick: () => openThread(c.id) }, c.kind === 'transcript' ? 'Whole transcript' : 'Whole conversation') : null;
  return h('article.quote', {},
    title && c.title?.length ? h('h2', {}, marked(c.title)) : where && c.heading ? h('p.small.soft', {}, `On “${c.heading}”`) : null,
    text,
    h('div.foot', {},
      h('span', {}, c.community || SOURCES[c.src]),
      c.created > 0 && h('span', {}, day(c.created)),
      c.score !== 0 && h('span', {}, count(c.score, 'point')),
      c.replies > 0 && !c.have && h('span', {}, `${count(c.replies, 'reply', 'replies')} not fetched`),
      c.copies > 0 && h('span', { title: 'Nearly identical posts, folded into this one' }, `posted ${num(c.copies + 1)} times`),
      c.suspicious && h('span', { style: { color: 'var(--bad)' } }, 'Contains instructions aimed at AI tools')),
    h('div.acts', {}, open, pin, safeLink(c.url)),
    replies);
}

/** Replies, and replies to those, as deep as they go. Each branch folds away. */
export function tree(items) {
  const root = h('div.tree');
  const path = [{ depth: -1, el: root }];
  for (const c of items) {
    while (path.at(-1).depth >= c.depth) path.pop();
    const kids = h('div.kids');
    path.at(-1).el.append(h('details.reply', { open: true, class: c.focus ? 'focus' : '' },
      h('summary', {}, h('span', {}, count(c.score, 'point')), c.created ? h('span', {}, day(c.created)) : null, c.orphan ? h('span', {}, 'answering a comment that was deleted or not fetched') : null),
      h('p.said.full', {}, marked(c.text)), kids));
    path.push({ depth: c.depth, el: kids });
  }
  return root;
}

export async function openThread(id) {
  const body = h('div.thread', { 'aria-busy': 'true' });
  const heading = h('h2', { id: 'th', tabindex: '-1' }, 'Opening');
  const d = h('dialog.panel', { 'aria-labelledby': 'th' }, h('div.head', {}, heading, h('button.btn.quiet.slim', { type: 'button', onclick: () => d.close() }, 'Close')), body);
  d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  document.body.append(d);
  d.showModal();
  try {
    const t = await app.engine.call('thread', { id, q: app.q });
    heading.textContent = t.heading || 'Conversation';
    const post = t.items[0]?.kind === 'post' ? t.items[0] : null;
    if (t.items[0]?.kind === 'transcript') fill(body, t.items.map((c) => h('p.said.full', { class: c.focus ? 'focus' : '' }, marked(c.text))));
    else fill(body, post ? h('div.stack', { class: post.focus ? 'focus' : '' }, post.text.length ? h('p.said.full', {}, marked(post.text)) : null, h('div.row.small.soft', {}, h('span', {}, count(post.score, 'point')), post.created ? h('span', {}, day(post.created)) : null, safeLink(post.url))) : null, tree(post ? t.items.slice(1) : t.items));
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

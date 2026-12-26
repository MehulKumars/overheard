// One conversation: the post, then every reply, as deep as they go.
import { h, fill, marked, day, ago, num, count, icon, outLink, toast, SOURCES, safeUrl } from '../dom.js';
import { app, ask, pinned, togglePin, go } from '../state.js';
import { complete } from '../collect.js';

const stars = (n) => (n > 0 ? h('span.stars', { role: 'img', 'aria-label': `${n} out of 5 stars` }, '★'.repeat(n), h('i', {}, '★'.repeat(5 - n))) : null);
const points = (c) => (c.score ? h('span', {}, count(c.score, ['bluesky', 'youtube'].includes(c.src) ? 'like' : 'point')) : null);
const words = (segments) => (segments ?? []).map((s) => s.t).join('');

function keepButton(c) {
  const b = h('button.tool', { type: 'button', onclick: () => { const on = togglePin(c, words(c.text).slice(0, 600)); draw(on); toast(on ? 'Kept for your report.' : 'Taken out of your report.'); } });
  const draw = (on) => { fill(b, icon('keep'), h('span', {}, on ? 'Kept' : 'Keep')); b.setAttribute('aria-pressed', String(on)); b.title = on ? 'Take out of your report' : 'Keep for your report'; };
  draw(pinned(c.id));
  return b;
}

const when = (c) => (c.created > 0 ? h('time', { title: day(c.created) }, ago(c.created * 1000)) : null);

/** Replies, and replies to those. Each branch folds away. */
function tree(items) {
  const root = h('div.tree');
  const path = [{ depth: -1, el: root }];
  for (const c of items) {
    while (path.at(-1).depth >= c.depth) path.pop();
    const kids = h('div.kids');
    path.at(-1).el.append(h('details.reply', { open: true, class: c.focus ? 'focus' : '' },
      h('summary', {}, stars(c.stars), when(c), points(c), c.orphan ? h('span', {}, 'answers a comment that isn\'t here') : null, c.suspicious ? h('span.bad', {}, 'contains instructions aimed at AI tools') : null, h('span.fold', {}, 'folded')),
      h('div.said', {}, marked(c.text), keepButton(c)), kids));
    path.push({ depth: c.depth, el: kids });
  }
  return root;
}

/** Only the branches that bear on the search, with what they were answering. */
function relevant(items) {
  const keep = new Set();
  const above = [];
  for (const c of items) {
    above.length = c.depth;
    above[c.depth] = c;
    if (c.on) for (const a of above) if (a) keep.add(a);
  }
  return items.filter((c) => keep.has(c));
}

export async function reader(el, id, fresh) {
  let everything = false;
  const draw = async () => {
    const t = await ask('thread', { id });
    if (!fresh()) return null;
    if (!t.items.length) { fill(el, h('div.hollow', {}, h('h2', {}, 'This conversation isn\'t here any more'), h('button.btn', { type: 'button', onclick: () => go('results') }, 'Back to the posts'))); return t; }
    const post = t.items[0].kind === 'post' && t.items[0].id === id ? t.items[0] : null;
    const replies = post ? t.items.slice(1) : t.items;
    const first = post ?? t.items[0];
    // Replies to the post start at the left edge, whether or not the post itself was fetched.
    const shift = post ? 1 : 0;
    for (const r of replies) r.depth = Math.max(0, r.depth - shift);
    const passing = app.project.about && !first.on && replies.some((r) => r.on);
    const shown = passing && !everything ? relevant(replies) : replies;
    const transcript = first.kind === 'transcript';
    // A tampered file could put anything here.
    const link = safeUrl(post?.url) ?? safeUrl(first.url);
    fill(el, h('article.reader', {},
      h('button.back', { type: 'button', onclick: () => go('results') }, icon('back'), 'Posts'),
      h('header', {},
        h('p.meta', {}, h('span', {}, [first.src === 'file' && first.community ? '' : SOURCES[first.src], first.community && first.community !== SOURCES[first.src] ? first.community : ''].filter(Boolean).join(', ')), when(first), post ? points(post) : null),
        post?.title?.length ? h('h1', {}, marked(post.title)) : t.heading ? h('h1', {}, t.heading) : h('h1.sr', {}, `Post on ${SOURCES[first.src]}`),
        post?.text?.length ? h('div.said', { class: [passing && !everything ? 'short' : '', post.title?.length ? '' : 'alone'].join(' ') }, marked(post.text)) : null,
        h('div.tools-row', {}, post ? keepButton(post) : null, link ? h('a.tool', { href: link, target: '_blank', rel: 'noopener noreferrer nofollow' }, icon('out'), h('span', {}, `Open on ${SOURCES[first.src]}`)) : null)),
      replies.length ? h('section', { 'aria-label': 'Replies' },
        h('div.replies-head', {}, h('h2', {}, passing && !everything ? `Where it mentions “${app.project.name}”` : transcript ? 'Transcript' : first.src === 'appstore' ? count(replies.length, 'review') : count(replies.length, 'reply', 'replies')),
          passing ? h('button.link', { type: 'button', onclick: () => { everything = !everything; draw(); } }, everything ? 'Show only the part about this' : `Show all ${num(replies.length)} replies`) : null),
        transcript ? h('div.said', {}, shown.map((c) => h('p', {}, marked(c.text)))) : tree(shown)) : h('p.quiet-note', { id: 'none' }, first.replies > 0 ? '' : 'No replies.')));
    return t;
  };
  const t = await draw();
  if (!t?.items.length) return;
  // Ask for what's missing: the post above a comment, or replies that weren't fetched with the search.
  const root = t.items.find((c) => c.id === id);
  const have = t.items.length - (root ? 1 : 0);
  if (root && have >= (root.replies ?? 0) * 0.6) return;
  const busy = h('p.quiet-note.loading', { role: 'status' }, root ? 'Getting the replies' : 'Getting the rest of the conversation');
  el.querySelector('.reader')?.append(busy);
  const got = await complete(id);
  if (!fresh()) return;
  if (got) await draw();
  else { busy.remove(); if (!have && root?.replies > 0) fill(el.querySelector('#none') ?? h('p'), `${count(root.replies, 'reply', 'replies')} couldn't be fetched. `, outLink(root.url, `Read them on ${SOURCES[root.src]}`)); }
}

// Finding subreddits while someone types, and letting them choose.
import { h, fill } from './dom.js';
import { findSubreddits, obvious, archiveState, cleanSub, names } from './sources.js';
import { within } from './common.js';

export const members = (n) => (n ? Intl.NumberFormat('en', { notation: 'compact' }).format(n) : '');

/**
 * What's on offer, and what's picked. Someone's own choices outlast a change of words;
 * everything else follows the search.
 */
export const newPicks = () => ({ words: '', found: [], said: new Map(), added: [], state: 'idle', all: true });

export function picked(p) {
  const auto = new Set(obvious(p.found).map((s) => s.name));
  return [...p.found.map((s) => s.name), ...p.added].filter((n, i, all) => all.indexOf(n) === i && (p.said.get(n) ?? auto.has(n)));
}

/** A row of subreddits to switch on and off. Call `look(text)` whenever the words change. */
export function subredditPicker(p, { onchange = () => {}, label = 'Subreddits', everywhere = false } = {}) {
  const box = h('div.subs', { hidden: true });
  let showAll = false;
  let adding = false;
  let timer;
  let turn = 0;

  const draw = () => {
    const on = new Set(picked(p));
    const known = [...p.found, ...p.added.filter((n) => !p.found.some((s) => s.name === n)).map((name) => ({ name, members: 0 }))];
    // Picked ones always show. The rest are kept to a handful until asked for.
    const shown = known.filter((s, i) => showAll || on.has(s.name) || p.said.has(s.name) || i < 7);
    const input = adding ? h('input', { type: 'text', placeholder: 'r/name', 'aria-label': 'Add a subreddit', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); add(input.value); } if (e.key === 'Escape') { adding = false; draw(); } }, onblur: () => add(input.value) }) : null;
    box.hidden = !known.length && p.state === 'idle' && !adding;
    fill(box,
      h('div.subs-head', {}, h('span', {}, label), p.state === 'looking' ? h('span.quiet-note.loading', { role: 'status' }, 'Looking') : !known.length && (p.state === 'none' || p.state === 'down') ? h('span.quiet-note', {}, p.state === 'down' ? 'They can\'t be looked up right now. Add the ones you know.' : 'None are named after this. Add one you know.') : null),
      h('div.platforms', { role: 'group', 'aria-label': label }, everywhere ? h('label', {}, h('input', { type: 'checkbox', checked: p.all, onchange: (e) => { p.all = e.target.checked; onchange(); } }), h('span', {}, 'All of Reddit')) : null, shown.map((s) => h('label', {}, h('input', { type: 'checkbox', checked: on.has(s.name), onchange: (e) => { p.said.set(s.name, e.target.checked); onchange(); } }), h('span', {}, `r/${s.name}`, s.members ? h('small', {}, ` ${members(s.members)}`) : null))),
        known.length > shown.length ? h('button.link', { type: 'button', onclick: () => { showAll = true; draw(); } }, `${known.length - shown.length} more`) : null,
        input ?? h('button.link', { type: 'button', onclick: () => { adding = true; draw(); box.querySelector('input[type=text]').focus(); } }, 'Add one')));
  };
  const add = (text) => {
    if (!adding) return;
    adding = false;
    const name = cleanSub(text.trim());
    if (name) { if (!p.added.includes(name)) p.added.push(name); p.said.set(p.found.find((s) => s.name.toLowerCase() === name.toLowerCase())?.name ?? name, true); }
    draw();
    onchange();
  };

  const look = (text) => {
    clearTimeout(timer);
    const words = names(text).join(' or ');
    if (words === p.words && p.state !== 'idle') { draw(); return; }
    const mine = ++turn;
    if (words.length < 3) { Object.assign(p, { words, found: [], state: 'idle' }); draw(); onchange(); return; }
    timer = setTimeout(async () => {
      const { up } = await archiveState();
      if (mine !== turn) return;
      // Naming one by hand still works while the archive is down. Its posts are fetched when it's back.
      if (!up) { Object.assign(p, { words, found: [], state: 'down' }); draw(); onchange(); return; }
      p.state = 'looking';
      draw();
      const found = await findSubreddits(words, { signal: within(15000) }).catch(() => []);
      if (mine !== turn) return;
      Object.assign(p, { words, found, state: found.length ? 'found' : 'none' });
      showAll = false;
      draw();
      onchange();
    }, 300);
  };
  draw();
  return { el: box, look, draw };
}

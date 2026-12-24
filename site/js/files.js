// Opening files: saved Reddit threads, account exports, archives, spreadsheets and transcripts.
import { h, toast } from './dom.js';
import { openFiles } from './search.js';

const field = (id, label, input) => h('div.field', {}, h('label', { for: id }, label), input);

/** `into` adds the files to the search on screen. */
export function filesDialog(into = false) {
  const words = h('input', { id: 'sv-w', type: 'text', placeholder: 'battery, charger' });
  const subs = h('input', { id: 'sv-s', type: 'text', placeholder: 'Any' });
  const score = h('input', { id: 'sv-m', type: 'number', placeholder: '0' });
  const after = h('input', { id: 'sv-a', type: 'date' });
  const before = h('input', { id: 'sv-b', type: 'date' });
  const split = (x) => x.value.split(',').map((y) => y.trim()).filter(Boolean);
  const take = (list, extra = {}) => { if (!list.length) return; d.close(); openFiles(list, { sieve: { words: split(words), communities: split(subs), min_score: Number(score.value) || 0, after: after.value, before: before.value, limit: 200000 }, ...extra }, into); };
  const pick = h('input.sr', { id: 'files', type: 'file', multiple: true, onchange: (e) => take([...e.target.files]) });
  const paste = h('textarea', { id: 'paste', rows: 5, placeholder: '0:00 Welcome back\n0:05 Today we\'re looking at…' });
  const title = h('input', { id: 'ptitle', type: 'text', placeholder: 'Optional' });
  const url = h('input', { id: 'purl', type: 'url', placeholder: 'https://www.youtube.com/watch?v=…' });
  const item = (t, ...text) => [h('dt', {}, t), h('dd', {}, text)];
  const d = h('dialog.box.wide', { 'aria-labelledby': 'f-t' }, h('div.inside', {},
    h('h2', { id: 'f-t' }, into ? 'Add files to this search' : 'Open files'),
    pick, h('label.drop', { for: 'files' }, h('b', {}, 'Choose files'), h('span', {}, 'or drop them anywhere on this page')),
    h('dl.kinds', {},
      item('A Reddit thread', 'Open it on Reddit, scroll until the replies have loaded, press Ctrl+S (Cmd+S on a Mac), then choose the saved page here.'),
      item('Your own Reddit history', 'Ask Reddit for ', h('a', { href: 'https://www.reddit.com/settings/data-request', target: '_blank', rel: 'noopener' }, 'a copy of your data'), ' and choose the zip. Messages inside it are never opened.'),
      item('Anything else with text', 'Subreddit archives (.jsonl, .zst), spreadsheets (.csv), video transcripts (.srt, .vtt), and Overheard backups.')),
    h('details', {}, h('summary', {}, 'Take only part of a big archive'), h('div.more', {}, field('sv-w', 'Contains any of', words), field('sv-s', 'Subreddits', subs), field('sv-a', 'From', after), field('sv-b', 'Until', before), field('sv-m', 'Lowest score', score))),
    h('details', {}, h('summary', {}, 'Paste a transcript'), h('div.more', {}, h('div.field.full', {}, h('label', { for: 'paste' }, 'Text'), paste), field('ptitle', 'Title', title), field('purl', 'Video link', url), h('div.full', {}, h('button.btn.plain', { type: 'button', onclick: () => { if (!paste.value.trim()) { toast('Paste some text first.'); return; } take([new File([paste.value], title.value.trim() || 'Pasted text')], { title: title.value.trim(), url: url.value.trim() }); } }, 'Open this text')))),
    h('p.fine', {}, 'Have a recording instead? ', h('a', { href: '#/video', onclick: () => d.close() }, 'Turn a video into notes'), '.'),
    h('div.actions', {}, h('button.btn.plain', { type: 'button', onclick: () => d.close() }, 'Close'))));
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
}

/** Dropping files anywhere works too. */
export function watchDrops(current) {
  const has = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  addEventListener('dragover', (e) => { if (has(e)) { e.preventDefault(); document.body.classList.add('dropping'); } });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
  addEventListener('drop', (e) => { if (!has(e)) return; e.preventDefault(); document.body.classList.remove('dropping'); document.querySelector('dialog[open]')?.close(); openFiles([...e.dataTransfer.files], {}, current()); });
}

import { h, fill, count, ago, toast, confirmBox } from '../dom.js';
import { app, go } from '../state.js';
import { LIVE, byId, cleanSub } from '../sources.js';
import { collect, importFiles, loadSample, removeBatch, watchRuns } from '../collect.js';
import { store } from '../store.js';

// Remembered while the tab is open, so leaving the view doesn't lose a half-filled form.
const form = { words: '', on: new Set(['hackernews']), values: {} };

export default async function view(el) {
  const key = await store.setting('youtube-key').catch(() => null);
  const runs = h('div');
  const options = h('div.stack');
  const start = h('button.btn', { type: 'submit' }, 'Collect');

  const drawOptions = () => {
    fill(options, LIVE.filter((s) => form.on.has(s.id)).map((s) => sourceFields(s, key)));
    start.disabled = !form.on.size;
    start.textContent = form.on.size > 1 ? `Collect from ${form.on.size} sources` : 'Collect';
  };
  const drawRuns = () => fill(runs, runList(drawRuns));
  watchRuns(() => { if (runs.isConnected) drawRuns(); });

  const live = h('form.sheet.stack.wide', { onsubmit: (e) => { e.preventDefault(); submit(drawRuns); } },
    h('div.stack', {},
      h('div.field', {}, h('label', { for: 'words' }, 'What do you want to know about?'),
        h('input', { id: 'words', type: 'text', value: form.words, placeholder: 'mechanical keyboard OR “split keyboard”', autocomplete: 'off', oninput: (e) => { form.words = e.target.value; } }),
        h('small', {}, 'Use OR between alternatives. Two or three plain words find more than a sentence does.')),
      h('div.field', {}, h('span.label', { id: 'where' }, 'Where should it look?'),
        h('div.kinds', { role: 'group', 'aria-labelledby': 'where' }, LIVE.map((s) => h('label.kind', {}, h('input', { type: 'checkbox', checked: form.on.has(s.id), onchange: (e) => { if (e.target.checked) form.on.add(s.id); else form.on.delete(s.id); drawOptions(); } }), h('b', {}, s.name), h('small', {}, s.about)))))),
    options,
    h('div.row', {}, start));
  drawOptions();
  drawRuns();

  fill(el,
    h('header', {}, h('h1', {}, 'Collect'), h('p.soft', {}, 'Search public communities, or add files you already have. Everything is stored in this browser and nowhere else.')),
    h('div.stack.wide', {},
      !app.project.batches.length && !app.runs.length ? h('div.note.row.apart', {}, h('p', {}, 'New here? Load 86 invented posts and see what each screen does.'), h('button.btn.quiet.slim', { type: 'button', onclick: async () => { await loadSample(); go('signals', ''); } }, 'Load the sample')) : null,
      runs, live, fileBox()));
}

function runList(redraw) {
  const old = app.project.batches.filter((b) => !app.runs.some((r) => r.batch === b)).sort((a, b) => b.at - a.at);
  if (!app.runs.length && !old.length) return null;
  const again = (b) => b.recipe && byId[b.source] && h('button.link', { type: 'button', onclick: () => { app.runs = app.runs.filter((r) => r.batch !== b); collect(b.source, b.recipe, { again: b }); } }, 'Check for new');
  const lookup = (b) => b.lookup?.length > 0 && h('button.btn.slim', { type: 'button', onclick: async () => { const ids = b.lookup; b.lookup = null; await collect('reddit', {}, { ids }); redraw(); } }, 'Fetch the text from the Reddit archive');
  const drop = (b) => h('button.link', { type: 'button', onclick: async () => { if (b.count && !(await confirmBox('Remove this collection?', `${count(b.count, 'item')} from “${b.label}” will be deleted from this project.`, 'Remove it'))) return; await removeBatch(b); redraw(); app.nav(); } }, 'Remove');
  return h('section.stack', { 'aria-label': 'Collections in this project' },
    h('div.runs', { 'aria-live': 'polite' },
      app.runs.map((r) => h('div.run', {},
        h('div', {}, h('p', {}, h('b', {}, r.label)), h('p.small', { class: r.state === 'failed' ? '' : 'soft', style: r.state === 'failed' ? { color: 'var(--bad)' } : null }, r.say, r.state === 'running' && r.added ? ` (${count(r.added, 'item')} so far)` : ''), lookup(r.batch) ? h('div.row', { style: { 'margin-top': '.5rem' } }, lookup(r.batch), h('span.small.soft', {}, 'Only the ids are sent.')) : null),
        h('div.row', {}, r.state === 'running' ? h('button.btn.quiet.slim', { type: 'button', onclick: () => r.abort.abort(new Error('stopped')) }, 'Stop') : [again(r.batch), app.project.batches.includes(r.batch) && drop(r.batch)]),
        r.state === 'running' ? h('progress', { 'aria-label': r.label, max: 1, ...(r.done == null ? {} : { value: r.done }) }) : null)),
      old.map((b) => h('div.run', {}, h('div', {}, h('p', {}, h('b', {}, b.label)), h('p.small.soft', {}, `${count(b.count, 'item')}, ${ago(b.at)}`), lookup(b)), h('div.row', {}, again(b), drop(b))))),
    app.project.batches.some((b) => b.count) && !app.runs.some((r) => r.state === 'running') ? h('div.row', {}, h('button.btn', { type: 'button', onclick: () => go('signals', '') }, 'See what people said')) : null);
}

function submit(redraw) {
  const picked = LIVE.filter((s) => form.on.has(s.id));
  // Finished rows make way for the new runs; they stay in the list below.
  app.runs = app.runs.filter((r) => r.state === 'running');
  for (const s of picked) {
    const v = { ...Object.fromEntries(s.fields.map((f) => [f.k, f.value ?? ''])), ...form.values[s.id], words: form.words.replace(/[“”]/g, '"').trim() };
    collect(s.id, v);
  }
  redraw();
  document.querySelector('.runs')?.scrollIntoView({ block: 'nearest' });
}

function sourceFields(s, key) {
  const v = (form.values[s.id] ??= Object.fromEntries(s.fields.map((f) => [f.k, f.value ?? ''])));
  const control = (f) => {
    const id = `${s.id}-${f.k}`;
    const set = (x) => { v[f.k] = x; };
    if (f.type === 'check') return h('label.tick', {}, h('input', { type: 'checkbox', checked: v[f.k], onchange: (e) => set(e.target.checked) }), f.label);
    let input;
    if (f.type === 'select') input = h('select', { id, onchange: (e) => set(f.options.find((o) => String(o[0]) === e.target.value)[0]) }, f.options.map(([val, text]) => h('option', { value: val, selected: v[f.k] === val }, text)));
    else if (f.type === 'area') input = h('textarea', { id, rows: 3, placeholder: f.placeholder, value: v[f.k], oninput: (e) => set(e.target.value) });
    else input = h('input', { id, type: f.type ?? 'text', value: v[f.k], placeholder: f.placeholder, required: f.required, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', list: f.options || f.suggest ? `${id}-list` : null, max: f.type === 'date' ? new Date().toISOString().slice(0, 10) : null, oninput: (e) => { set(e.target.value); if (f.suggest) suggest(s, e.target, list); } });
    const list = f.options && f.type !== 'select' ? h('datalist', { id: `${id}-list` }, f.options.map((o) => h('option', { value: o }))) : f.suggest ? h('datalist', { id: `${id}-list` }) : null;
    return h('div.field', { style: f.type === 'area' || f.k === 'subs' ? { 'grid-column': '1 / -1' } : null }, h('label', { for: id }, f.label), input, list, f.hint && h('small', {}, f.hint));
  };
  return h('fieldset', {}, h('legend', {}, s.name), s.needsKey ? keyBox(key) : null, h('div.grid.tight', {}, s.fields.map(control)));
}

let timer;
function suggest(s, input, list) {
  clearTimeout(timer);
  const parts = input.value.split(',');
  const last = cleanSub(parts.at(-1).trim());
  if (last.length < 2) return;
  timer = setTimeout(async () => {
    try {
      const found = await s.suggest(last, AbortSignal.timeout(8000));
      const head = parts.slice(0, -1).map((p) => p.trim()).filter(Boolean).join(', ');
      fill(list, found.map((o) => h('option', { value: head ? `${head}, ${o.value}` : o.value }, o.note)));
    } catch { /* suggestions are a convenience */ }
  }, 450);
}

function keyBox(key) {
  const input = h('input', { id: 'yt-key', type: 'password', value: key ?? '', autocomplete: 'off', placeholder: 'AIza…' });
  return h('div.stack', { style: { 'margin-bottom': '1rem' } },
    h('div.field', {}, h('label', { for: 'yt-key' }, 'Your YouTube API key'),
      h('div.row', {}, h('div', { style: { flex: '1 1 14rem' } }, input), h('button.btn.quiet', { type: 'button', onclick: async () => { await store.set('youtube-key', input.value.trim() || null); toast(input.value.trim() ? 'Key saved in this browser.' : 'Key removed.'); } }, 'Save key')),
      h('small', {}, 'Stays in this browser and is only ever sent to Google.')),
    h('details', {}, h('summary', {}, 'How to get a free key'), h('ol.steps', {},
      h('li', {}, 'Open ', h('a', { href: 'https://console.cloud.google.com/projectcreate', target: '_blank', rel: 'noopener' }, 'Google Cloud'), ' and create a project. No card is needed.'),
      h('li', {}, 'Open the ', h('a', { href: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com', target: '_blank', rel: 'noopener' }, 'YouTube Data API v3'), ' page and press Enable.'),
      h('li', {}, 'Under Credentials, create an API key, then paste it here. Limit it to the YouTube Data API to be safe.'))),
    h('p.small.soft', {}, 'By using this source you agree to the ', h('a', { href: 'https://www.youtube.com/t/terms', target: '_blank', rel: 'noopener' }, 'YouTube Terms of Service'), '. See also the ', h('a', { href: 'https://policies.google.com/privacy', target: '_blank', rel: 'noopener' }, 'Google Privacy Policy'), '. YouTube\'s rules don\'t allow statistics from this data, so these comments can be read, searched and quoted but aren\'t counted, and they\'re deleted after 30 days.'));
}

function fileBox() {
  const pick = h('input.sr', { id: 'files', type: 'file', multiple: true, onchange: (e) => { take(e.target.files); e.target.value = ''; } });
  const words = h('input', { id: 'sv-w', type: 'text', placeholder: 'battery, charger' });
  const subs = h('input', { id: 'sv-s', type: 'text', placeholder: 'any' });
  const score = h('input', { id: 'sv-m', type: 'number', placeholder: '0' });
  const after = h('input', { id: 'sv-a', type: 'date' });
  const before = h('input', { id: 'sv-b', type: 'date' });
  const limit = h('select', { id: 'sv-l' }, [[50000, '50,000'], [200000, '200,000'], [500000, '500,000']].map(([v, t]) => h('option', { value: v, selected: v === 200000 }, t)));
  const sieve = () => ({ words: words.value.split(',').map((x) => x.trim()).filter(Boolean), communities: subs.value.split(',').map((x) => x.trim()).filter(Boolean), min_score: Number(score.value) || 0, after: after.value, before: before.value, limit: Number(limit.value) });
  const take = (files) => { if (files.length) { importFiles([...files], { sieve: sieve() }); document.querySelector('.main').scrollIntoView(); } };
  const drop = h('div.drop', { ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'), ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer.files); } },
    h('p', {}, h('b', {}, 'Drop files here')), h('label.btn.quiet', { for: 'files', tabindex: -1 }, 'Choose files'), pick,
    h('p.small.soft', {}, 'zip, html, json, jsonl, zst, csv, srt, vtt or txt'));
  pick.addEventListener('focus', () => { drop.querySelector('label').style.outline = '3px solid var(--s1)'; });
  pick.addEventListener('blur', () => { drop.querySelector('label').style.outline = ''; });
  const paste = h('textarea', { id: 'paste', rows: 5, placeholder: '0:00 Welcome back\n0:05 Today we\'re looking at…' });
  const ptitle = h('input', { id: 'ptitle', type: 'text', placeholder: 'Optional' });
  const purl = h('input', { id: 'purl', type: 'url', placeholder: 'https://www.youtube.com/watch?v=…' });
  return h('section.stack', {}, h('h2', {}, 'Add files you have'), drop,
    h('div', {},
      h('details', {}, h('summary', {}, 'What can I add, and how do I get it?'), h('dl.stack', {},
        item('Everything you saved, posted and commented on Reddit', 'On Reddit, open Settings, then Privacy, and request a copy of your data. Reddit sends a zip. Drop it in whole: only your posts, comments and saved items are read. Messages and IP logs inside it are never opened.'),
        item('A Reddit thread you have open', 'Scroll until the comments you want have loaded, press Ctrl+S (Cmd+S on a Mac), and drop the saved page here.'),
        item('An archive of a subreddit', h('span', {}, 'The ', h('a', { href: 'https://arctic-shift.photon-reddit.com/download-tool', target: '_blank', rel: 'noopener' }, 'Arctic Shift download tool'), ' gives you .jsonl files. Large .zst dumps work too: they\'re unpacked as they\'re read, so set a filter below first.')),
        item('A video transcript', 'On YouTube, open the description, press Show transcript, then copy the text and paste it below. Files from .srt and .vtt work as well.'),
        item('Reviews, survey answers, support tickets', 'Any .csv with a column of text. Columns called text, review, comment, date, score and rating are picked up by name.'))),
      h('details', {}, h('summary', {}, 'Filter large archives while they load'), h('div.grid', {}, field('sv-w', 'Contains any of', words), field('sv-s', 'Subreddits', subs), field('sv-a', 'From', after), field('sv-b', 'Until', before), field('sv-m', 'Lowest score', score), field('sv-l', 'Stop after this many items', limit)), h('p.small.soft', { style: { 'margin-top': '.5rem' } }, 'Used for .jsonl and .zst files.')),
      h('details', {}, h('summary', {}, 'Paste a transcript or other text'), h('div.stack', {}, field('paste', 'Text', paste), h('div.grid', {}, field('ptitle', 'Title', ptitle), field('purl', 'Video link', purl)),
        h('div.row', {}, h('button.btn', { type: 'button', onclick: async () => { if (!paste.value.trim()) { toast('Paste some text first.'); return; } await importFiles([new File([paste.value], ptitle.value.trim() || 'Pasted text')], { title: ptitle.value.trim(), url: purl.value.trim() }); paste.value = ''; document.querySelector('.main').scrollIntoView(); } }, 'Add text'))))));
}

const item = (t, d) => h('div', {}, h('dt', {}, h('b', {}, t)), h('dd.soft', {}, d));
const field = (id, label, input) => h('div.field', {}, h('label', { for: id }, label), input);

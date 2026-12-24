// The first screen: type something, pick where to look, search.
import { h, fill, count, ago, toast, confirmBox } from '../dom.js';
import { app, go, newProject, save, itemCount, loaded } from '../state.js';
import { LIVE, byId, SE_SITES, LEMMY_SITES, cleanSub } from '../sources.js';
import { collect, importFiles, loadSample, removeBatch, watchRuns } from '../collect.js';
import { recent, switchTo, deleteProject, openProject, free } from '../projects.js';
import { store } from '../store.js';

const CHIPS = { reddit: 'Reddit', youtube: 'YouTube', hackernews: 'Hacker News', stackexchange: 'Stack Exchange', lemmy: 'Lemmy', github: 'GitHub' };
const WHEN = [['', 'Any time'], ['30', 'Past month'], ['90', 'Past 3 months'], ['365', 'Past year'], ['pick', 'Choose dates…']];
const AMOUNT = [[100, 'A quick look (100 each)'], [300, 'A good sample (300 each)'], [1000, 'As much as possible (1,000 each)']];

// Kept while the tab is open, so going back finds the form as it was left.
const form = { tab: 'search', words: '', on: new Set(['hackernews', 'lemmy']), subs: '', when: '', from: '', to: '', amount: 300, replies: true, site: 'stackoverflow', server: 'lemmy.world', repo: '', videos: '', place: 'reddit', whole: '', wholeWhen: '90' };
try { const last = JSON.parse(localStorage.getItem('overheard-form')); if (last?.on?.length) form.on = new Set(last.on.filter((x) => byId[x])); } catch { /* first visit, or private window */ }

let archive = null;
/** Ask the Reddit archive whether it's up, at most once every five minutes. */
function archiveState() {
  if (!archive || Date.now() - archive.at > 3e5) archive = { at: Date.now(), done: byId.reddit.check({ signal: AbortSignal.timeout(15000) }).then((r) => ({ up: true, text: r.text }), () => ({ up: false })) };
  return archive.done;
}

const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const range = (when) => (when === 'pick' ? { after: form.from, before: form.to } : when ? { after: ymd(Date.now() - when * 864e5), before: '' } : { after: '', before: '' });

export default async function view(el) {
  const adding = app.view === 'add';
  const key = await store.setting('youtube-key').catch(() => null);
  const body = h('div');
  const tabs = { search: 'Search', whole: 'Whole subreddit', files: 'Open files' };
  const pick = h('div.switch', { role: 'group', 'aria-label': 'What to do' }, Object.entries(tabs).map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(form.tab === k), onclick: () => { form.tab = k; for (const b of pick.children) b.setAttribute('aria-pressed', String(b.textContent === t)); draw(); } }, t)));
  const draw = () => fill(body, form.tab === 'whole' ? whole(adding, draw) : form.tab === 'files' ? files(adding) : search(adding, key, draw));
  draw();
  fill(el, h('div.home', { class: adding ? 'adding' : '' },
    adding ? h('div.stack', {}, h('h1', {}, `Add to “${app.project.name}”`), collections()) : null,
    pick, body, adding ? null : await recents()));
}

/** Open a new search, or stay in this one, and start collecting. */
async function begin(name, jobs, adding) {
  if (!adding) {
    if (!(await free())) return;
    openProject(newProject(name.slice(0, 80)));
    await save();
  }
  app.runs = app.runs.filter((r) => r.state === 'running');
  for (const [id, config] of jobs) collect(id, config);
  go('posts');
}

// ---------------------------------------------------------------- search a topic

function search(adding, key, draw) {
  const words = h('input', { id: 'words', type: 'search', value: form.words, placeholder: 'mechanical keyboards', autocomplete: 'off', enterkeyhint: 'search', 'aria-describedby': 'problem', oninput: (e) => { form.words = e.target.value; } });
  const problem = h('p.problem', { id: 'problem', role: 'alert' });
  const chips = h('div.chips', { role: 'group', 'aria-label': 'Where to look' }, Object.entries(CHIPS).map(([id, name]) => h('label.chip', { title: byId[id].about }, h('input', { type: 'checkbox', checked: form.on.has(id), onchange: (e) => { if (e.target.checked) form.on.add(id); else form.on.delete(id); try { localStorage.setItem('overheard-form', JSON.stringify({ on: [...form.on] })); } catch { /* private window */ } extras(); } }), name)));
  const slot = h('div.stack');
  const more = h('div');
  let opened = false;

  const extras = () => {
    fill(slot, form.on.has('reddit') ? subreddits('subs', 'Which subreddits?', 'MechanicalKeyboards, keyboards', true) : null, form.on.has('youtube') ? youtube(key) : null);
    const inputs = [
      form.on.has('stackexchange') && field('site', 'Stack Exchange site', h('input', { id: 'site', type: 'text', value: form.site, list: 'sites', autocomplete: 'off', oninput: set('site') }), h('datalist', { id: 'sites' }, SE_SITES.map((x) => h('option', { value: x })))),
      form.on.has('lemmy') && field('server', 'Lemmy server', h('select', { id: 'server', onchange: set('server') }, LEMMY_SITES.map((x) => h('option', { value: x, selected: x === form.server }, x)))),
      form.on.has('github') && field('repo', 'Only this GitHub repository', h('input', { id: 'repo', type: 'text', value: form.repo, placeholder: 'owner/name', autocomplete: 'off', oninput: set('repo') })),
    ].filter(Boolean);
    fill(more, inputs.length ? h('details', { open: opened, ontoggle: (e) => { opened = e.target.open; } }, h('summary', {}, 'More options'), h('div.grid', {}, inputs)) : null);
    problem.textContent = '';
  };
  extras();

  return h('form.stack.wide', { onsubmit: (e) => {
    e.preventDefault();
    const say = (t, el) => { problem.textContent = t; el?.focus(); };
    const text = form.words.replace(/[“”]/g, '"').trim();
    if (!form.on.size) return say('Pick at least one platform.');
    if (!text && !(form.on.size === 1 && form.on.has('youtube') && form.videos.trim())) return say('Type what you want to know about.', words);
    if (form.on.has('reddit') && !form.subs.trim()) return say('Name at least one subreddit to search, or turn Reddit off.', document.getElementById('subs'));
    const dates = range(form.when);
    const common = { words: text, ...dates, max: form.amount, replies: form.replies };
    const own = { reddit: { subs: form.subs }, stackexchange: { site: form.site }, lemmy: { site: form.server }, github: { repo: form.repo }, youtube: { videos: form.videos } };
    return begin(text || 'YouTube videos', LIVE.filter((s) => form.on.has(s.id)).map((s) => [s.id, { ...common, ...own[s.id] }]), adding);
  } },
    h('div.stack', {},
      adding ? h('label', { for: 'words' }, 'What else do you want to know about?') : h('h1', {}, h('label', { for: 'words' }, 'What do you want to know about?')),
      h('div.searchbox', {}, words, h('button.btn', { type: 'submit' }, 'Search')), problem),
    h('div.stack', {}, chips, slot, options([['when', WHEN], ['amount', AMOUNT]], draw), more));
}

const set = (k) => (e) => { form[k] = e.target.value; };
const field = (id, label, ...input) => h('div.field', {}, h('label', { for: id }, label), input);

/** The two or three choices most people might change, as one quiet line. */
function options(list, draw, whenKey = 'when') {
  return h('div.stack', {},
    h('div.quiet', {}, list.map(([k, choices]) => h('select', { 'aria-label': k === 'amount' ? 'How many' : 'How far back', onchange: (e) => { const v = choices.find((c) => String(c[0]) === e.target.value)[0]; form[k] = v; if (k !== 'amount') draw(); } }, choices.map(([v, t]) => h('option', { value: v, selected: form[k] === v }, t)))),
      h('label.tick', {}, h('input', { type: 'checkbox', checked: form.replies, onchange: (e) => { form.replies = e.target.checked; } }), 'Include replies')),
    form[whenKey] === 'pick' ? h('div.grid', {}, field('from', 'From', h('input', { id: 'from', type: 'date', value: form.from, max: ymd(Date.now()), onchange: set('from') })), field('to', 'Until', h('input', { id: 'to', type: 'date', value: form.to, max: ymd(Date.now()), onchange: set('to') }))) : null);
}

function subreddits(k, label, placeholder, several) {
  const list = h('datalist', { id: `${k}-list` });
  const status = h('p.note', { hidden: true });
  archiveState().then((s) => { if (!s.up) { fill(status, h('b', {}, 'Reddit search is down right now. '), 'It depends on a volunteer archive that isn\'t answering. You can still ', h('button.link', { type: 'button', onclick: () => { form.tab = 'files'; app.render(); } }, 'open saved threads or your Reddit export'), '.'); status.hidden = false; } });
  return h('div.stack', {}, h('div.field', {}, h('label', { for: k }, label), h('input', { id: k, type: 'text', value: form[k], placeholder, list: list.id, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', oninput: (e) => { form[k] = e.target.value; suggest(e.target, list, several); } }), list,
    several ? h('small', {}, 'Separate several with commas. Reddit can only be searched one subreddit at a time.') : null), status);
}

let timer;
function suggest(input, list, several) {
  clearTimeout(timer);
  const parts = several ? input.value.split(',') : [input.value];
  const last = cleanSub(parts.at(-1).trim());
  if (last.length < 2) return;
  timer = setTimeout(async () => {
    try {
      const found = await byId.reddit.suggest(last, AbortSignal.timeout(8000));
      const head = parts.slice(0, -1).map((p) => p.trim()).filter(Boolean).join(', ');
      fill(list, found.map((o) => h('option', { value: head ? `${head}, ${o.value}` : o.value }, o.note)));
    } catch { /* suggestions are a convenience */ }
  }, 450);
}

function youtube(key) {
  const input = h('input', { id: 'yt-key', type: 'password', value: key ?? '', autocomplete: 'off', placeholder: 'AIza…' });
  const videos = field('videos', 'Only these videos (optional)', h('textarea', { id: 'videos', rows: 2, value: form.videos, placeholder: 'Paste YouTube links, or leave this empty to search', oninput: set('videos') }));
  const saveKey = async () => { await store.set('youtube-key', input.value.trim() || null); toast(input.value.trim() ? 'Key saved in this browser.' : 'Key removed.'); app.render(); };
  if (key) return videos;
  return h('div.stack', {},
    h('div.field', {}, h('label', { for: 'yt-key' }, 'YouTube needs a free key of your own'),
      h('div.row', {}, h('div', { style: { flex: '1 1 14rem' } }, input), h('button.btn.quiet', { type: 'button', onclick: saveKey }, 'Save key')),
      h('small', {}, 'It stays in this browser and is only ever sent to Google.')),
    h('details', {}, h('summary', {}, 'How to get one (about 3 minutes)'), h('ol.steps', {},
      h('li', {}, 'Open ', h('a', { href: 'https://console.cloud.google.com/projectcreate', target: '_blank', rel: 'noopener' }, 'Google Cloud'), ' and create a project. No card is needed.'),
      h('li', {}, 'Open the ', h('a', { href: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com', target: '_blank', rel: 'noopener' }, 'YouTube Data API v3'), ' page and press Enable.'),
      h('li', {}, 'Under Credentials, create an API key and paste it here.')),
    h('p.small.soft', {}, 'By using this source you agree to the ', h('a', { href: 'https://www.youtube.com/t/terms', target: '_blank', rel: 'noopener' }, 'YouTube Terms of Service'), '. See also the ', h('a', { href: 'https://policies.google.com/privacy', target: '_blank', rel: 'noopener' }, 'Google Privacy Policy'), '. YouTube\'s rules don\'t allow statistics from this data, so these comments can be read and quoted but aren\'t counted, and they\'re deleted after 30 days.')));
}

// ---------------------------------------------------------------- a whole subreddit

function whole(adding, draw) {
  const reddit = form.place === 'reddit';
  const problem = h('p.problem', { id: 'problem', role: 'alert' });
  const input = reddit ? subreddits('whole', 'Which subreddit?', 'MechanicalKeyboards', false)
    : h('div.grid', {}, field('whole', 'Which community?', h('input', { id: 'whole', type: 'text', value: form.whole, placeholder: 'technology@lemmy.world', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', oninput: set('whole') })), field('server', 'Read it through', h('select', { id: 'server', onchange: set('server') }, LEMMY_SITES.map((x) => h('option', { value: x, selected: x === form.server }, x)))));
  return h('form.stack.wide', { onsubmit: (e) => {
    e.preventDefault();
    const name = reddit ? cleanSub(form.whole.trim()) : form.whole.trim().replace(/^!/, '');
    if (!name) { problem.textContent = reddit ? 'Type the name of a subreddit.' : 'Type the name of a community.'; document.getElementById('whole').focus(); return; }
    const config = { whole: true, ...range(form.wholeWhen), replies: form.replies, words: '' };
    begin(reddit ? `r/${name}` : name, [reddit ? ['reddit', { ...config, subs: name }] : ['lemmy', { ...config, community: name, site: form.server }]], adding);
  } },
    h('div.stack', {},
      adding ? null : h('h1', {}, 'Get every post and every reply'),
      h('p.soft', {}, 'Fetches all the posts from one place, with their replies, and the replies to those, as deep as they go.'),
      h('div.chips', { role: 'group', 'aria-label': 'Platform' }, [['reddit', 'Reddit'], ['lemmy', 'Lemmy']].map(([k, t]) => h('label.chip', {}, h('input', { type: 'radio', name: 'place', checked: form.place === k, onchange: () => { form.place = k; form.whole = ''; draw(); } }), t)))),
    h('div.stack', {}, input, problem),
    options([['wholeWhen', WHEN]], draw, 'wholeWhen'),
    h('div.row', {}, h('button.btn', { type: 'submit' }, reddit ? 'Get this subreddit' : 'Get this community'), h('span.small.soft', {}, 'Up to 100,000 posts and replies. Busy places take a few minutes.')));
}

// ---------------------------------------------------------------- files

function files(adding) {
  const words = h('input', { id: 'sv-w', type: 'text', placeholder: 'battery, charger' });
  const subs = h('input', { id: 'sv-s', type: 'text', placeholder: 'any' });
  const score = h('input', { id: 'sv-m', type: 'number', placeholder: '0' });
  const after = h('input', { id: 'sv-a', type: 'date' });
  const before = h('input', { id: 'sv-b', type: 'date' });
  const sieve = () => ({ words: words.value.split(',').map((x) => x.trim()).filter(Boolean), communities: subs.value.split(',').map((x) => x.trim()).filter(Boolean), min_score: Number(score.value) || 0, after: after.value, before: before.value, limit: 200000 });
  const take = async (list, extra = {}) => {
    if (!list.length) return;
    if (!adding) {
      if (!(await free())) return;
      openProject(newProject(list[0].name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Files'));
      await save();
    }
    app.runs = app.runs.filter((r) => r.state === 'running');
    const work = importFiles([...list], { sieve: sieve(), ...extra });
    go('posts');
    await work;
  };
  const pick = h('input.sr', { id: 'files', type: 'file', multiple: true, onchange: (e) => take([...e.target.files]) });
  const drop = h('label.drop', { for: 'files', ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'), ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); take([...e.dataTransfer.files]); } },
    h('b', {}, 'Drop files here, or click to choose'), h('span.soft', {}, 'Saved Reddit threads, your Reddit export, archive dumps, spreadsheets, transcripts'));
  const paste = h('textarea', { id: 'paste', rows: 5, placeholder: '0:00 Welcome back\n0:05 Today we\'re looking at…' });
  const ptitle = h('input', { id: 'ptitle', type: 'text', placeholder: 'Optional' });
  const purl = h('input', { id: 'purl', type: 'url', placeholder: 'https://www.youtube.com/watch?v=…' });
  const item = (t, d) => h('div', {}, h('dt', {}, h('b', {}, t)), h('dd.soft', {}, d));
  return h('div.stack.wide', {},
    adding ? null : h('h1', {}, 'Open files you have'),
    h('div', {}, pick, drop),
    h('div', {},
      h('details', {}, h('summary', {}, 'What can I open, and how do I get it?'), h('dl.stack', {},
        item('A Reddit thread', 'Open the thread, scroll until the comments you want have loaded, press Ctrl+S (Cmd+S on a Mac), and drop the saved page here.'),
        item('Everything you saved, posted and commented on Reddit', h('span', {}, 'Ask Reddit for ', h('a', { href: 'https://www.reddit.com/settings/data-request', target: '_blank', rel: 'noopener' }, 'a copy of your data'), ' and drop the zip here whole. Only your posts, comments and saved items are read. Messages and IP logs inside it are never opened.')),
        item('An archive of a subreddit', '.jsonl and .zst files of any size. They\'re unpacked as they\'re read.'),
        item('A video transcript', 'An .srt or .vtt file, or text copied from YouTube\'s Show transcript panel.'),
        item('Reviews, survey answers, support tickets', 'Any .csv with a column of text.'),
        item('A backup from Overheard', 'Files ending in .overheard.json.'))),
      h('details', {}, h('summary', {}, 'Only part of a big archive'), h('div.grid', {}, field('sv-w', 'Contains any of', words), field('sv-s', 'Subreddits', subs), field('sv-a', 'From', after), field('sv-b', 'Until', before), field('sv-m', 'Lowest score', score)), h('p.small.soft', { style: { 'margin-top': '.5rem' } }, 'Set this before you add the file. It applies to .jsonl and .zst.')),
      h('details', {}, h('summary', {}, 'Paste text instead'), h('div.stack', {}, field('paste', 'Transcript or other text', paste), h('div.grid', {}, field('ptitle', 'Title', ptitle), field('purl', 'Video link', purl)),
        h('div.row', {}, h('button.btn', { type: 'button', onclick: () => { if (!paste.value.trim()) { toast('Paste some text first.'); return; } take([new File([paste.value], ptitle.value.trim() || 'Pasted text')], { title: ptitle.value.trim(), url: purl.value.trim() }); } }, 'Open this text'))))),
    h('p', {}, 'Have a recording? ', h('a', { href: '#/video' }, 'Turn a video into notes'), '.'));
}

// ---------------------------------------------------------------- lists

async function recents() {
  const list = await recent();
  const box = h('section.stack.recent', {});
  const draw = (all) => {
    if (!list.length) { fill(box, h('p.soft', {}, 'Not sure what you\'d get? ', h('button.link', { type: 'button', onclick: async () => { if (!(await free())) return; openProject(newProject('Sample: notes apps')); await loadSample(); go('posts'); } }, 'Look at an example'), '.')); return; }
    fill(box, h('h2', {}, 'Recent'), h('ul.rows', {}, (all ? list : list.slice(0, 5)).map(({ p, at }) => h('li', {},
      h('button.link.name', { type: 'button', onclick: () => switchTo(p) }, p.name),
      h('span.soft', {}, `${count(itemCount(p), 'item')}, ${ago(at)}`),
      h('button.link.soft', { type: 'button', 'aria-label': `Delete ${p.name}`, onclick: async () => { if (await deleteProject(p)) { list.splice(list.findIndex((x) => x.p === p), 1); draw(all); } } }, 'Delete')))),
      !all && list.length > 5 ? h('button.link', { type: 'button', onclick: () => draw(true) }, `Show all ${list.length}`) : null);
  };
  draw(false);
  return box;
}

/** What this search is made of, with a way to refresh or drop each part. */
function collections() {
  const box = h('div.stack');
  const draw = () => fill(box, app.project.batches.length ? h('ul.rows', {}, app.project.batches.map((b) => {
    const busy = app.runs.some((r) => r.batch === b && r.state === 'running');
    return h('li', {}, h('span.name', {}, b.label), h('span.soft', {}, busy ? 'Working…' : `${count(b.count, 'item')}, ${ago(b.at)}`),
      h('span.row', {}, b.recipe && byId[b.source] && !busy ? h('button.link', { type: 'button', onclick: () => { app.runs = app.runs.filter((r) => r.batch !== b); collect(b.source, b.recipe, { again: b }); draw(); } }, 'Check for new') : null,
        busy ? null : h('button.link', { type: 'button', onclick: async () => { if (b.count && !(await confirmBox('Remove this part?', `${count(b.count, 'item')} from “${b.label}” will be deleted.`, 'Remove'))) return; await loaded(); await removeBatch(b); draw(); } }, 'Remove')));
  })) : h('p.soft', {}, 'Nothing here yet.'));
  watchRuns(() => { if (box.isConnected) draw(); });
  draw();
  return box;
}

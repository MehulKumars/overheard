// The first screen: type something, choose where to look, search.
import { h, fill, ago, icon, toast } from '../dom.js';
import { app, go, newProject, resetList, save } from '../state.js';
import { LIVE, SE_SITES, LEMMY_SITES, cleanSub, archiveState } from '../sources.js';
import { loadSample } from '../collect.js';
import { recent, switchTo, deleteProject, openProject, free } from '../projects.js';
import { form, WHEN, startSearch, startWhole, placeIn, remember } from '../search.js';
import { subredditPicker, picked } from '../subreddits.js';
import { filesDialog } from '../files.js';
import { store } from '../store.js';
import { host } from '../host.js';

let whole = false;
let opened = false;

export default async function view(el) {
  const box = h('div.home');
  let key = await store.setting('youtube-key').catch(() => null);
  const past = await recent();
  const draw = () => { fill(box, whole ? wholeForm() : searchForm(), recents(past)); };

  const when = (k, label) => {
    const today = new Date().toISOString().slice(0, 10);
    const date = (id, text) => h('label.date', {}, h('span', {}, text), h('input', { type: 'date', value: form[id], max: today, onchange: (e) => { form[id] = e.target.value; } }));
    const dates = h('span.dates', { hidden: form[k] !== 'pick' }, date('from', 'From'), date('to', 'to'));
    return [h('select', { 'aria-label': label, onchange: (e) => { form[k] = e.target.value; dates.hidden = form[k] !== 'pick'; remember(); } }, WHEN.map(([v, t]) => h('option', { value: v, selected: v === form[k] }, t))), dates];
  };

  function searchForm() {
    const problem = h('p.problem', { id: 'problem', role: 'alert' });
    const words = h('input', { id: 'words', type: 'search', value: form.words, placeholder: 'A product, company or topic', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search', 'aria-describedby': 'problem', oninput: (e) => { form.words = e.target.value; look(); } });
    const subs = subredditPicker(form.picks, { everywhere: host.reddit, label: host.reddit ? 'Look in' : 'Subreddits', onchange: () => { problem.textContent = ''; } });
    // "r/notes" is already the name of a place, so there's nothing to look up.
    const look = () => subs.look(form.on.has('reddit') && !/^r\//i.test(form.words.trim()) && !placeIn(form.words) ? form.words : '');
    const aside = h('p.aside', { 'aria-live': 'polite' });
    const more = h('div.more', { hidden: !opened });
    const note = async () => {
      fill(aside);
      if (form.on.has('reddit') && !(await archiveState()).up && form.on.has('reddit')) fill(aside, 'A website can only read Reddit through an outside archive, which is down right now. For live Reddit, ', redditApp(), '.');
    };
    const options = () => fill(more,
      field('videos', 'Only these YouTube videos', h('input', { id: 'videos', type: 'text', value: form.videos, placeholder: 'Paste links', autocomplete: 'off', oninput: set('videos') })),
      field('repo', 'Only this GitHub repository', h('input', { id: 'repo', type: 'text', value: form.repo, placeholder: 'owner/name', autocomplete: 'off', oninput: set('repo') })),
      field('site', 'Stack Exchange site', h('input', { id: 'site', type: 'text', value: form.site, list: 'sites', autocomplete: 'off', oninput: set('site') }), h('datalist', { id: 'sites' }, SE_SITES.map((x) => h('option', { value: x })))),
      field('server', 'Lemmy server', h('select', { id: 'server', onchange: set('server') }, LEMMY_SITES.map((x) => h('option', { value: x, selected: x === form.server }, x)))));
    const chips = LIVE.length < 2 ? null : h('div.platforms', { role: 'group', 'aria-label': 'Where to look' }, LIVE.map((s) => h('label', { title: s.about }, h('input', { type: 'checkbox', checked: form.on.has(s.id), onchange: async (e) => {
      const { checked } = e.target;
      if (checked && s.id === 'youtube' && !key) { key = await keyDialog(); if (!key) { e.target.checked = false; return; } }
      if (checked) form.on.add(s.id); else form.on.delete(s.id);
      remember(); problem.textContent = ''; note(); look();
    } }), h('span', {}, s.name))));
    options(); note();
    // Words that came from a link go nowhere until the person does something with them.
    if (form.linked) form.linked = false; else look();
    const toggle = LIVE.length < 2 ? null : h('button.link', { type: 'button', 'aria-expanded': String(opened), onclick: () => { opened = !opened; more.hidden = !opened; toggle.setAttribute('aria-expanded', String(opened)); } }, 'More options');
    return h('form.ask', { onsubmit: (e) => {
      e.preventDefault();
      const text = form.words.trim();
      const videos = form.on.has('youtube') && form.videos.trim();
      if (!text && !videos) { problem.textContent = 'Type what you want to know about.'; words.focus(); return; }
      if (!form.on.size && !placeIn(text)) { problem.textContent = 'Choose at least one platform.'; return; }
      if (host.reddit && !form.picks.all && !picked(form.picks).length && !placeIn(text)) { problem.textContent = 'Choose at least one place to look.'; return; }
      startSearch(text);
    } },
      h('h1', {}, h('label', { for: 'words' }, 'See what people say about…')),
      h('div.searchbox', {}, icon('search'), words, h('button', { type: 'submit' }, 'Search')),
      problem, chips, subs.el, h('div.settings', {}, when('when', 'How far back'), toggle), more, aside,
      h('div.others', {}, h('button.link', { type: 'button', onclick: () => { whole = true; draw(); box.querySelector('#whole').focus(); } }, 'Get whole subreddits'), host.reddit ? null : h('button.link', { type: 'button', onclick: () => filesDialog() }, 'Open files')));
  }

  function wholeForm() {
    const problem = h('p.problem', { id: 'problem', role: 'alert' });
    const subs = subredditPicker(form.wholePicks, { onchange: () => { problem.textContent = ''; } });
    const topic = () => (placeIn(form.whole) || /^r\//i.test(form.whole.trim()) ? '' : form.whole);
    const input = h('input', { id: 'whole', type: 'search', value: form.whole, placeholder: 'A topic, or a name like r/MechanicalKeyboards', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': 'problem', oninput: (e) => { form.whole = e.target.value; subs.look(topic()); } });
    const aside = h('p.aside', { 'aria-live': 'polite' });
    archiveState().then((s) => { if (!s.up) fill(aside, 'A website can only read Reddit through an outside archive, which is down right now. For live subreddits, ', redditApp(), '. Lemmy communities work here, for example technology@lemmy.world.'); });
    subs.look(topic());
    return h('form.ask', { onsubmit: (e) => {
      e.preventDefault();
      const exact = placeIn(form.whole);
      const chosen = picked(form.wholePicks);
      if (!exact && !chosen.length && /\s/.test(form.whole.trim())) { problem.textContent = 'Pick a subreddit, or type its exact name.'; input.focus(); return; }
      const places = exact ? [exact] : chosen.length ? chosen.map((n) => placeIn(`r/${n}`)) : [placeIn(`r/${cleanSub(form.whole.trim())}`)].filter(Boolean);
      if (!places.length) { problem.textContent = 'Type a topic, or the name of a subreddit.'; input.focus(); return; }
      startWhole(places, form.wholeWhen);
    } },
      h('h1', {}, h('label', { for: 'whole' }, 'Get whole subreddits')),
      h('div.searchbox', {}, icon('search'), input, h('button', { type: 'submit' }, 'Get posts')),
      problem, subs.el, h('div.settings', {}, when('wholeWhen', 'How far back')), h('p.aside', {}, host.reddit ? 'Every reply to every post, and the replies to those. Reddit lists a subreddit\'s newest 1,000 posts.' : 'Every post, every reply, and the replies to those. Up to 100,000 at a time.'), aside,
      h('div.others', {}, h('button.link', { type: 'button', onclick: () => { whole = false; draw(); box.querySelector('#words').focus(); } }, host.reddit ? 'Search all of Reddit instead' : 'Search everywhere instead')));
  }

  draw();
  fill(el, box);
}

/** Websites aren't let into Reddit any more. Apps that run inside it are. */
const redditApp = () => h('a', { href: 'https://github.com/MehulKumars/overheard/tree/main/reddit-app#running-your-own-copy', target: '_blank', rel: 'noopener' }, 'use Overheard inside Reddit');
const set = (k) => (e) => { form[k] = e.target.value; };
const field = (id, label, ...input) => h('div.field', {}, h('label', { for: id }, label), input);

/** YouTube asks everyone to bring their own key. Resolves to the key, or null. */
export function keyDialog() {
  return new Promise((done) => {
    const input = h('input', { id: 'yt-key', type: 'password', autocomplete: 'off', placeholder: 'AIza…' });
    const link = (href, t) => h('a', { href, target: '_blank', rel: 'noopener' }, t);
    const d = h('dialog.box', { 'aria-labelledby': 'yk-t' }, h('form', { method: 'dialog', onsubmit: async (e) => { e.preventDefault(); const v = input.value.trim(); if (!v) { input.focus(); return; } await store.set('youtube-key', v); toast('Key saved in this browser.'); d.close(v); } },
      h('h2', { id: 'yk-t' }, 'Connect YouTube'),
      h('p', {}, 'YouTube needs a free key of your own. It takes about three minutes, and no card.'),
      h('ol.steps', {},
        h('li', {}, 'Open ', link('https://console.cloud.google.com/projectcreate', 'Google Cloud'), ' and create a project.'),
        h('li', {}, 'Open the ', link('https://console.cloud.google.com/apis/library/youtube.googleapis.com', 'YouTube Data API v3'), ' page and press Enable.'),
        h('li', {}, 'Under Credentials, create an API key and paste it here.')),
      h('div.field', {}, h('label', { for: 'yt-key' }, 'Your key'), input),
      h('p.fine', {}, 'It stays in this browser and is only sent to Google. By using it you agree to the ', link('https://www.youtube.com/t/terms', 'YouTube Terms of Service'), ' and ', link('https://policies.google.com/privacy', 'Google Privacy Policy'), '. Comments are deleted from here after 30 days, as YouTube requires.'),
      h('div.actions', {}, h('button.btn', { type: 'submit' }, 'Connect'), h('button.btn.plain', { type: 'button', onclick: () => d.close('') }, 'Cancel'))));
    d.addEventListener('close', () => { d.remove(); done(d.returnValue || null); });
    document.body.append(d);
    d.showModal();
    input.focus();
  });
}

function recents(list) {
  const box = h('section.recent', {});
  const draw = (all) => {
    if (!list.length && host.reddit) { fill(box); return; }
    if (!list.length) { fill(box, h('p.aside', {}, 'New here? ', h('button.link', { type: 'button', onclick: async () => { if (!(await free())) return; openProject(newProject('Example: notes apps')); resetList(); await loadSample(); await save(); go('results'); } }, 'Look at an example'), '.')); return; }
    fill(box, h('h2', {}, 'Recent'), h('ul', {}, (all ? list : list.slice(0, 5)).map(({ p, at }) => h('li', {},
      h('button.open', { type: 'button', onclick: () => switchTo(p) }, h('span', {}, p.name), h('time', {}, ago(at))),
      h('button.shut', { type: 'button', 'aria-label': `Delete ${p.name}`, title: 'Delete', onclick: async () => { if (await deleteProject(p)) { list.splice(list.findIndex((x) => x.p === p), 1); draw(all); } } }, icon('close'))))),
      !all && list.length > 5 ? h('button.link', { type: 'button', onclick: () => draw(true) }, `Show all ${list.length}`) : null);
  };
  draw(false);
  return box;
}

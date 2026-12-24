// What the search form holds, and starting a search from it.
import { app, go, newProject, save, resetList } from './state.js';
import { LIVE, byId, cleanSub, names } from './sources.js';
import { collect, importFiles } from './collect.js';
import { openProject, free } from './projects.js';
import { newPicks, picked } from './subreddits.js';
import { store } from './store.js';
import { host } from './host.js';

const DEFAULT = ['reddit', 'bluesky', 'hackernews', 'appstore', 'lemmy'];
export const WHEN = [['7', 'Past week'], ['30', 'Past month'], ['90', 'Past 3 months'], ['365', 'Past year'], ['', 'Any time'], ['pick', 'Choose dates']];

// Kept while the tab is open, so going back finds the form as it was left.
export const form = { words: '', on: new Set(DEFAULT.filter((x) => byId[x])), when: '365', from: '', to: '', picks: newPicks(), site: 'stackoverflow', server: 'lemmy.world', repo: '', videos: '', whole: '', wholePicks: newPicks(), wholeWhen: '30' };
let saved = null;
try { saved = JSON.parse(localStorage.getItem('overheard-search')); } catch { /* first visit, or private window */ }
if (Array.isArray(saved?.on) && saved.on.length) form.on = new Set(saved.on.filter((x) => byId[x]));
else store.setting('youtube-key').then((k) => { if (k) form.on.add('youtube'); }).catch(() => {});
if (saved?.when !== 'pick' && WHEN.some(([v]) => v === saved?.when)) form.when = saved.when;

export const remember = () => { try { localStorage.setItem('overheard-search', JSON.stringify({ on: [...form.on], when: form.when })); } catch { /* private window */ } };

const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
/** The chosen period as two dates. "Until 5 March" includes 5 March. */
export const range = (when) => (when === 'pick' ? { after: form.from, before: form.to ? ymd(Date.parse(form.to) + 864e5) : '' } : { after: when ? ymd(Date.now() - Number(when) * 864e5) : '', before: '' });

/** "r/notes" and "technology@lemmy.world" name a place to read whole, not words to look for. */
export function placeIn(text) {
  const t = text.trim();
  const sub = /^(?:https?:\/\/(?:www\.|old\.)?reddit\.com\/)?\/?r\/(\w{2,})\/?(?:new\/?)?$/i.exec(t);
  if (sub) return { id: 'reddit', name: `r/${cleanSub(sub[1])}`, config: { subs: cleanSub(sub[1]) } };
  if (byId.lemmy && /^!?[\w-]+@[\w-]+(\.[\w-]+)+$/.test(t)) return { id: 'lemmy', name: t.replace(/^!/, ''), config: { community: t.replace(/^!/, '') } };
  return null;
}

async function begin(project, jobs) {
  if (!(await free())) return false;
  openProject(project);
  resetList();
  await save();
  for (const [id, config] of jobs) collect(id, config);
  go('results');
  return true;
}

/** Fetch every post and reply from one or more places. */
export function startWhole(places, when) {
  const jobs = places.map((p) => [p.id, { ...p.config, whole: true, replies: true, words: '', ...range(when), site: form.server }]);
  const name = places.map((p) => p.name).join(', ').slice(0, 80);
  return begin(newProject(name, '', { whole: name, when }), jobs);
}

/** Look for something everywhere that's switched on. */
export function startSearch(text) {
  const words = text.replace(/[“”]/g, '"').trim();
  const place = placeIn(words);
  if (place) return startWhole([place], form.wholeWhen);
  form.words = words;
  remember();
  const common = { words, ...range(form.when), max: 300, replies: true };
  // Still looking for subreddits? Then the search finds them itself.
  const ready = form.picks.words === names(words).join(' or ') && form.picks.state !== 'looking';
  const subs = ready || form.picks.added.length ? picked(form.picks) : [];
  const everywhere = form.picks.all !== false;
  const own = { reddit: { subs: subs.join(','), ...(host.reddit ? { all: everywhere, auto: !ready && !form.picks.added.length } : {}) }, stackexchange: { site: form.site }, lemmy: { site: form.server }, github: { repo: form.repo }, youtube: { videos: form.videos } };
  // Every subreddit it found was switched off, so Reddit isn't wanted this time.
  const skip = !host.reddit && ready && form.picks.found.length && !subs.length;
  const jobs = LIVE.filter((s) => form.on.has(s.id) && !(skip && s.id === 'reddit')).map((s) => [s.id, { ...common, ...own[s.id] }]);
  const { site, server, repo, videos, when, from, to } = form;
  const project = newProject((names(words).join(' or ') || 'YouTube videos').slice(0, 80), words, { words, on: [...form.on], subs, all: everywhere, site, server, repo, videos, when, from, to });
  if (ready) project.found = form.picks.found.slice(0, 30);
  return begin(project, jobs);
}

/** Put a past search's choices back into the form. */
export function refill(f) {
  if (!f) return;
  for (const k of ['words', 'when', 'from', 'to', 'site', 'server', 'repo', 'videos']) if (typeof f[k] === 'string' && !f.whole) form[k] = f[k];
  if (Array.isArray(f.on)) form.on = new Set(f.on.filter((x) => byId[x]));
  form.picks = newPicks();
  form.picks.all = f.all !== false;
  if (Array.isArray(f.subs)) { form.picks.added = [...f.subs]; for (const s of f.subs) form.picks.said.set(s, true); }
}

/** Open files as a new search, or add them to the one on screen. */
export async function openFiles(files, extra = {}, into = false) {
  if (!files.length) return;
  if (!into) {
    if (!(await free())) return;
    openProject(newProject(files[0].name.replace(/(\.overheard)?\.[^.]+$/, '').slice(0, 80) || 'Files'));
    resetList();
    await save();
  }
  const work = importFiles([...files], extra);
  if (app.view !== 'results') go('results');
  await work;
}

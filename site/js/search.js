// What the search form holds, and starting a search from it.
import { app, go, newProject, save, resetList } from './state.js';
import { LIVE, byId, cleanSub, names } from './sources.js';
import { collect, importFiles } from './collect.js';
import { openProject, free } from './projects.js';
import { store } from './store.js';

const DEFAULT = ['reddit', 'bluesky', 'hackernews', 'appstore', 'lemmy'];
export const WHEN = [['7', 'Past week'], ['30', 'Past month'], ['90', 'Past 3 months'], ['365', 'Past year'], ['', 'Any time']];

// Kept while the tab is open, so going back finds the form as it was left.
export const form = { words: '', on: new Set(DEFAULT), when: '365', subs: '', site: 'stackoverflow', server: 'lemmy.world', repo: '', videos: '', whole: '', wholeWhen: '30' };
let saved = null;
try { saved = JSON.parse(localStorage.getItem('overheard-search')); } catch { /* first visit, or private window */ }
if (Array.isArray(saved?.on) && saved.on.length) form.on = new Set(saved.on.filter((x) => byId[x]));
else store.setting('youtube-key').then((k) => { if (k) form.on.add('youtube'); }).catch(() => {});
if (WHEN.some(([v]) => v === saved?.when)) form.when = saved.when;

export const remember = () => { try { localStorage.setItem('overheard-search', JSON.stringify({ on: [...form.on], when: form.when })); } catch { /* private window */ } };

const since = (days) => (days ? new Date(Date.now() - Number(days) * 864e5).toISOString().slice(0, 10) : '');

/** "r/notes" and "technology@lemmy.world" name a place to read whole, not words to look for. */
export function placeIn(text) {
  const t = text.trim();
  const sub = /^(?:https?:\/\/(?:www\.|old\.)?reddit\.com\/)?\/?r\/(\w{2,})\/?(?:new\/?)?$/i.exec(t);
  if (sub) return { id: 'reddit', name: `r/${cleanSub(sub[1])}`, config: { subs: cleanSub(sub[1]) } };
  if (/^!?[\w-]+@[\w-]+(\.[\w-]+)+$/.test(t)) return { id: 'lemmy', name: t.replace(/^!/, ''), config: { community: t.replace(/^!/, '') } };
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

/** Fetch every post and reply from one place. */
export function startWhole(place, days) {
  const config = { ...place.config, whole: true, replies: true, words: '', after: since(days), before: '', site: form.server };
  return begin(newProject(place.name, '', { whole: place.name, when: days }), [[place.id, config]]);
}

/** Look for something everywhere that's switched on. */
export function startSearch(text) {
  const words = text.replace(/[“”]/g, '"').trim();
  const place = placeIn(words);
  if (place) return startWhole(place, form.wholeWhen);
  form.words = words;
  remember();
  const common = { words, after: since(form.when), before: '', max: 300, replies: true };
  const own = { reddit: { subs: form.subs }, stackexchange: { site: form.site }, lemmy: { site: form.server }, github: { repo: form.repo }, youtube: { videos: form.videos } };
  const jobs = LIVE.filter((s) => form.on.has(s.id)).map((s) => [s.id, { ...common, ...own[s.id] }]);
  // Someone who names subreddits, videos or a repository has already said where to look.
  const { subs, site, server, repo, videos, when } = form;
  return begin(newProject((names(words).join(' or ') || 'YouTube videos').slice(0, 80), words, { words, on: [...form.on], subs, site, server, repo, videos, when }), jobs);
}

/** Put a past search's choices back into the form. */
export function refill(f) {
  if (!f) return;
  for (const k of ['words', 'when', 'subs', 'site', 'server', 'repo', 'videos']) if (typeof f[k] === 'string' && !f.whole) form[k] = f[k];
  if (Array.isArray(f.on)) form.on = new Set(f.on.filter((x) => byId[x]));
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

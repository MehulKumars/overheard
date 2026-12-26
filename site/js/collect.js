// Fetching posts and opening files.
import { app, save, saveBatch, loaded } from './state.js';
import { byId, byPrefix, describe, archiveState, Plain } from './sources.js';
import { within } from './common.js';
import { store } from './store.js';
import { host } from './host.js';
import { toast, count } from './dom.js';

const encoder = new TextEncoder();
const watchers = new Set();
const onrun = () => { for (const fn of watchers) fn(); };
/** Call `fn` whenever a collection moves forward. Returns a way to stop. */
export const watchRuns = (fn) => { watchers.add(fn); return () => watchers.delete(fn); };

export const running = () => app.runs.some((r) => r.state === 'running');

function begin(label, batch) {
  const run = { label, source: batch.source, state: 'running', say: 'Starting', done: null, added: 0, already: 0, deleted: 0, abort: new AbortController(), batch, project: app.project };
  app.runs.unshift(run);
  onrun();
  return run;
}

function batchFor(label, source, recipe, id) {
  const p = app.project;
  let b = p.batches.find((x) => x.id === id);
  if (!b) { b = { id: p.next++, label, source, recipe, count: 0, at: Date.now() }; p.batches.push(b); }
  return b;
}

async function settle(run, b) {
  // Someone may have switched projects while this was running.
  if (app.project !== run.project) return;
  if (run.added || run.already) await saveBatch(b.id);
  const before = b.count;
  b.count = before + run.added;
  b.at = Date.now();
  if (!b.count && !b.lookup?.length && !b.waiting) app.project.batches = app.project.batches.filter((x) => x !== b);
  await save();
  navigator.storage?.persist?.().catch(() => {});
}

/** Run a live source. Whatever arrived before an error or a stop is kept. */
export async function collect(id, config, { again, ids } = {}) {
  const src = byId[id];
  const label = again?.label ?? (ids ? 'Your saved items' : describe(id, config));
  const b = batchFor(label, id, ids ? null : config, again?.id);
  const run = begin(label, b);
  let kept = Date.now();
  try {
    await loaded();
    const x = { signal: run.abort.signal, say: (s) => { run.say = s; onrun(); }, found: (all) => { run.project.found = all.slice(0, 30); }, used: (subs) => { b.subs = subs; }, note: (t) => { run.note = [run.note, t].filter(Boolean).join(' '); }, salt: run.project.salt, key: id === 'youtube' ? await store.setting('youtube-key') : null };
    const steps = ids ? src.lookup(ids, x) : src.run(config, x);
    let step = await steps.next();
    while (!step.done) {
      if (app.project !== run.project) return run;
      const { data, hint, say, done } = step.value;
      const report = Array.isArray(data) && !data.length ? { added: 0, already: 0, deleted: 0, posts: [] } : await app.engine.call('ingest', { name: 'reply.json', batch: b.id, about: run.project.about, ...hint }, { data: encoder.encode(JSON.stringify(data)) }).catch((e) => { if (/no posts|recognises/.test(e.message)) return { added: 0, already: 0, deleted: 0, posts: [] }; throw e; });
      run.added += report.added; run.already += report.already; run.deleted += report.deleted; run.say = say ?? run.say; run.done = done ?? null;
      onrun();
      if (Date.now() - kept > 20000) { kept = Date.now(); await saveBatch(b.id); }
      step = await steps.next(report);
    }
    run.state = 'done';
    run.say = finished(run, again);
    delete b.waiting;
    if (id === 'reddit' && !ids) { const { days } = await archiveState(); if (days > 1) run.note = `The Reddit archive is behind. Its newest post is ${days} days old.`; }
  } catch (e) {
    const stopped = run.abort.signal.aborted;
    run.state = stopped ? 'stopped' : 'failed';
    run.code = e.code;
    // The archive is down, not the search. Keep it, so it can be finished later.
    if (e.code === 'down') b.waiting = true;
    if (!stopped && !(e instanceof Plain) && e.name !== 'EngineError') console.error(e);
    run.say = stopped ? `Stopped. ${keptNote(run)}` : `${e.message} ${keptNote(run)}`.trim();
  }
  run.done = null;
  await settle(run, b);
  onrun();
  return run;
}

const keptNote = (r) => (r.added ? `Kept ${count(r.added, 'item')} that had already arrived.` : '');

function finished(r, again) {
  const parts = [];
  if (r.added) parts.push(again ? `${count(r.added, 'new item')} since last time` : `Added ${count(r.added, 'item')}`);
  else parts.push(again ? 'Nothing new since last time' : r.already ? 'Everything found was already here' : 'Nothing matched. Try fewer or different words, or a wider date range');
  if (r.added && r.already) parts.push(`${count(r.already, 'item')} you already had`);
  if (r.deleted) parts.push(`${count(r.deleted, 'deleted item')} skipped`);
  return `${parts.join(', ')}.`;
}

const STREAMED = /\.(zst|jsonl|ndjson)$/i;

export async function importFiles(files, { sieve, title, url } = {}) {
  for (const f of files) {
    if (/\.json$/i.test(f.name) && f.size < 4e8 && (await f.slice(0, 40).text()).includes('"overheard":')) { await (await import('./projects.js')).openProjectFile(f); return 'opened'; }
    const b = batchFor(f.name || 'Pasted text', 'file', null);
    const run = begin(b.label, b);
    try {
      await loaded();
      const params = { name: f.name, batch: b.id, title, url };
      let r;
      if (STREAMED.test(f.name) || f.size > 6e7) {
        if (!STREAMED.test(f.name)) throw new Plain('That file is too big to open in one piece. Files over 60 MB need to be .jsonl or .zst.');
        r = await app.engine.call('stream', { ...params, sieve }, { source: f, progress: (p) => { run.done = p; run.say = `Reading, ${Math.floor(p * 100)}%`; onrun(); } });
      } else {
        run.say = 'Reading'; onrun();
        r = await app.engine.call('ingest', params, { data: new Uint8Array(await f.arrayBuffer()) });
      }
      Object.assign(run, { added: r.added, already: r.already, deleted: r.deleted, state: 'done' });
      run.say = [r.label && r.label !== 'Rows of text' ? `${r.label}.` : '', finished(run), r.filtered ? `${count(r.filtered, 'line')} didn't match your filter.` : '', r.stopped ? 'Stopped at the item limit you set.' : '', r.cut ? 'Only the first part was read, because the rest needs more memory than a browser gives. To read all of it, unpack the file first (zstd -d --long=31), then open the .jsonl file.' : '', r.damaged ? `${count(r.damaged, 'line')} couldn't be read.` : ''].filter(Boolean).join(' ');
      if (r.lookup?.length) { b.lookup = r.lookup; run.lookup = r.lookup; run.say = `${r.label}. ${r.added ? finished(run) : ''} ${count(r.lookup.length, 'saved item')} came without text.`; }
    } catch (e) {
      run.state = 'failed';
      run.say = e instanceof Error ? e.message : 'That file couldn\'t be read.';
    }
    run.done = null;
    await settle(run, b);
    onrun();
  }
}

const tried = new Set();

/** Fetch the rest of a conversation when someone opens it. Resolves to true when something new arrived. */
export async function complete(thread) {
  const p = app.project;
  const src = byPrefix[thread.split(':')[0]];
  const b = p.batches.find((x) => x.source === src?.id && x.recipe);
  if (!b || tried.has(thread) || (src.id === 'reddit' && !(await archiveState()).up)) return false;
  tried.add(thread);
  let added = 0;
  let changed = 0;
  try {
    for await (const { data, hint } of src.open(thread, { signal: within(host.reddit ? 120000 : 40000), salt: p.salt, key: src.id === 'youtube' ? await store.setting('youtube-key') : null })) {
      if (app.project !== p) return false;
      const r = await app.engine.call('ingest', { name: 'reply.json', batch: b.id, ...hint }, { data: encoder.encode(JSON.stringify(data)) }).catch(() => ({ added: 0, already: 0 }));
      added += r.added;
      changed += r.added + r.already;
    }
  } catch (e) { if (!(e instanceof Plain)) console.warn(e); }
  if (changed && app.project === p) { b.count += added; await saveBatch(b.id); await save(); }
  return changed > 0;
}

/** Try again for anything that was waiting for the Reddit archive. The first time also explains what's missing. */
export async function retryWaiting() {
  const p = app.project;
  for (const b of p.batches.filter((x) => x.waiting)) {
    const tried = app.runs.find((r) => r.batch === b);
    if (tried?.state === 'running' || (tried && !(await archiveState()).up) || app.project !== p) continue;
    app.runs = app.runs.filter((r) => r !== tried);
    collect(b.source, b.recipe, { again: b });
  }
}

/** Attach one more subreddit to the search on screen. */
export function addSubreddit(name, base) {
  const p = app.project;
  const b = p.batches.find((x) => x.source === 'reddit' && x.waiting && !x.recipe.whole);
  if (p.form) p.form.subs = [...new Set([...(p.form.subs || []), name])];
  if (!b) return collect('reddit', { ...base, subs: name, all: false, auto: false });
  b.recipe.subs = [...new Set([...String(b.recipe.subs || '').split(','), name].filter(Boolean))].join(',');
  app.runs = app.runs.filter((r) => r.batch !== b);
  return collect('reddit', b.recipe, { again: b });
}

/** Fetch whatever is new since each part of this search was last run. */
export function update() {
  app.runs = app.runs.filter((r) => r.state === 'running');
  for (const b of app.project.batches) if (b.recipe && byId[b.source] && !app.runs.some((r) => r.batch === b)) collect(b.source, b.recipe, { again: b });
}

export async function loadSample() {
  const res = await fetch(new URL('../data/sample.jsonl', import.meta.url));
  if (!res.ok) { toast('The sample didn\'t load. Check your connection.'); return; }
  const b = batchFor('Sample: invented posts about made-up notes apps', 'sample', null);
  const run = begin(b.label, b);
  await loaded();
  const r = await app.engine.call('ingest', { name: 'sample.jsonl', batch: b.id }, { data: new Uint8Array(await res.arrayBuffer()) });
  Object.assign(run, { added: r.added, already: r.already, state: 'done' });
  run.say = finished(run);
  if (!app.project.names.length) app.project.names = ['Quillo', 'Notewell', 'Inkbase'];
  await settle(run, b);
  onrun();
}

// Running collections and importing files. Shared by the Collect view and the start-up code.
import { app, save, saveBatch, loaded } from './state.js';
import { byId, describe, Plain } from './sources.js';
import { store } from './store.js';
import { toast, count } from './dom.js';

const encoder = new TextEncoder();
const watchers = new Set();
const onrun = () => { for (const fn of watchers) fn(); };
/** Call `fn` whenever a collection moves forward. */
export const watchRuns = (fn) => { watchers.add(fn); };

export const running = () => app.runs.some((r) => r.state === 'running');

function begin(label, batch) {
  const run = { label, state: 'running', say: 'Starting', done: null, added: 0, already: 0, deleted: 0, abort: new AbortController(), batch, project: app.project };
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
  if (!b.count && !b.lookup?.length) app.project.batches = app.project.batches.filter((x) => x !== b);
  await save();
  navigator.storage?.persist?.().catch(() => {});
}

/** Run a live source. Whatever arrived before an error or a stop is kept. */
export async function collect(id, config, { again, ids } = {}) {
  const src = byId[id];
  const label = again?.label ?? (ids ? 'Saved items, filled in from the Reddit archive' : describe(id, config));
  const b = batchFor(label, id, ids ? null : config, again?.id);
  const run = begin(label, b);
  let kept = Date.now();
  try {
    await loaded();
    const x = { signal: run.abort.signal, say: (s) => { run.say = s; onrun(); }, key: id === 'youtube' ? await store.setting('youtube-key') : null };
    const steps = ids ? src.lookup(ids, x) : src.run(config, x);
    let step = await steps.next();
    while (!step.done) {
      if (app.project !== run.project) return run;
      const { data, hint, say, done } = step.value;
      const report = await app.engine.call('ingest', { name: 'reply.json', batch: b.id, ...hint }, { data: encoder.encode(JSON.stringify(data)) }).catch((e) => { if (/no posts|recognises/.test(e.message)) return { added: 0, already: 0, deleted: 0, posts: [] }; throw e; });
      run.added += report.added; run.already += report.already; run.deleted += report.deleted; run.say = say ?? run.say; run.done = done ?? null;
      onrun(); app.head();
      if (Date.now() - kept > 20000) { kept = Date.now(); await saveBatch(b.id); }
      step = await steps.next(report);
    }
    run.state = 'done';
    run.say = finished(run, again);
  } catch (e) {
    const stopped = run.abort.signal.aborted;
    run.state = stopped ? 'stopped' : 'failed';
    if (!stopped && !(e instanceof Plain) && e.name !== 'EngineError') console.error(e);
    run.say = stopped ? `Stopped. ${keptNote(run)}` : `${e.message} ${keptNote(run)}`.trim();
  }
  run.done = null;
  await settle(run, b);
  onrun(); app.head();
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
      run.say = [r.label && r.label !== 'Rows of text' ? `${r.label}.` : '', finished(run), r.filtered ? `${count(r.filtered, 'line')} didn't match your filter.` : '', r.stopped ? 'Stopped at the item limit you set.' : '', r.damaged ? `${count(r.damaged, 'line')} couldn't be read.` : ''].filter(Boolean).join(' ');
      if (r.lookup?.length) { b.lookup = r.lookup; run.lookup = r.lookup; run.say = `${r.label}. ${r.added ? finished(run) : ''} Reddit lists ${count(r.lookup.length, 'saved item')} here by id only, without the text.`; }
    } catch (e) {
      run.state = 'failed';
      run.say = e instanceof Error ? e.message : 'That file couldn\'t be read.';
    }
    run.done = null;
    await settle(run, b);
    onrun(); app.head();
  }
}

export async function removeBatch(b) {
  await app.engine.call('remove', { batch: b.id });
  await store.dropItems(app.project.id, b.id);
  app.project.batches = app.project.batches.filter((x) => x.id !== b.id);
  app.runs = app.runs.filter((r) => r.batch !== b);
  await save();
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

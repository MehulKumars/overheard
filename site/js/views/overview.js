// What a whole search adds up to. Everything here narrows the list of posts when clicked.
import { h, fill, marked, day, num, count, icon, SOURCES, PENS, promptBox } from '../dom.js';
import { app, ask, list, narrowed, save } from '../state.js';
import { LIVE, byId, cleanSub } from '../sources.js';
import { lines } from '../charts.js';
import { addSubreddit } from '../collect.js';
import { members } from '../subreddits.js';
import { range as period } from '../search.js';

export async function overview(el, fresh, narrow) {
  const q = narrowed();
  const [facts, rows, signals, trend, themes, places] = await Promise.all([ask('overview'), ask('rows', { q: narrowed(false), limit: 1 }), ask('signals', { q }), ask('trends', { q }), ask('themes', { q, limit: 14 }), ask('communities', { q, limit: 9 })]);
  const top = signals.summary.filter((s) => s.items > 1 || (s.items && signals.scope < 40)).sort((a, b) => b.voices - a.voices).slice(0, 6);
  const quotes = await Promise.all(top.map((s) => ask('signals', { q, cat: s.cat, limit: 1 })));
  if (!fresh()) return;
  const p = app.project;
  const busy = app.runs.some((r) => r.state === 'running');
  // "25 Nov 2026" says nothing "25 Nov" doesn't, when it's all one year.
  const years = new Set((trend.labels ?? []).map((l) => /\d{4}$/.exec(l)?.[0]));
  const labels = (trend.labels ?? []).map((l) => (years.size === 1 && / /.test(l) ? l.replace(/,? \d{4}$/, '') : l));
  const range = facts.to ? (day(facts.from) === day(facts.to) ? day(facts.to) : `${day(facts.from)} to ${day(facts.to)}`) : '';

  // One line per place that was asked, whether or not it had anything.
  const asked = new Map((p.form?.on ?? []).map((id) => [id, { n: 0 }]));
  for (const [src, n] of rows.sources) asked.set(src, { n });
  for (const r of app.runs) if (byId[r.source] && r.state !== 'done') asked.set(r.source, { ...(asked.get(r.source) ?? { n: 0 }), run: r });
  const sources = [...asked].sort((a, b) => b[1].n - a[1].n);

  fill(el, h('div.overview', {},
    h('header', {}, h('h1', {}, p.name),
      h('p.lead', {}, !rows.total && busy ? 'Looking…' : `${count(rows.total, 'conversation')}${facts.voices ? ` involving ${count(facts.voices, 'person', 'people')}` : ''}${range ? `, ${range}` : ''}.`)),
    top.length ? h('section', {}, h('h2', {}, 'What people say'), h('ul.saying', {}, top.map((s, i) => {
      const quote = quotes[i].quotes?.items[0];
      return h('li', {}, h('button', { type: 'button', onclick: () => narrow({ cat: s.cat }) },
        h('span.what', {}, h('b', {}, PENS[s.cat].name), h('span', {}, count(s.voices, 'person', 'people'))),
        quote ? h('span.said', {}, marked(quote.text)) : null));
    }))) : null,
    signals.scope > 7 && labels.length > 2 ? h('section', {}, h('h2', {}, 'When'), lines({ labels, unit: trend.unit, series: [{ name: 'Posts and replies', values: trend.series[0].values }] })) : null,
    themes.themes.length > 2 ? h('section', {}, h('h2', {}, 'What keeps coming up'), h('ul.words', {}, themes.themes.map((t) => h('li', {}, h('button', { type: 'button', onclick: () => narrow({ words: `"${t.label}"` }), title: `${count(t.voices, 'person', 'people')} used this` }, t.label, h('span', {}, num(t.voices))))))) : null,
    sources.length && LIVE.length > 1 ? h('section', {}, h('h2', {}, 'Where'), h('ul.where', {}, sources.map(([id, { n, run }]) => {
      const src = byId[id];
      const link = src?.link && p.about ? src.link({ words: p.about, subs: p.form?.subs, site: p.form?.site }) : null;
      return h('li', {}, n ? h('button.link', { type: 'button', onclick: () => narrow({ src: id }) }, SOURCES[id] ?? id) : h('span', {}, SOURCES[id] ?? id),
        h('span.soft', {}, run?.state === 'running' ? 'Searching' : n ? count(n, 'conversation') : run?.code === 'down' ? 'Waiting for the archive' : run?.state === 'failed' ? 'Couldn\'t be searched' : 'Nothing found'),
        link ? h('a.tool', { href: link, 'aria-label': `Search on ${SOURCES[id]}`, target: '_blank', rel: 'noopener noreferrer' }, h('span', {}, `Search on ${SOURCES[id]}`), icon('out')) : h('span', {}));
    }))) : null,
    subreddits(p, narrow),
    places.communities.filter((c) => c.name && c.name !== SOURCES[c.src]).length > 1 ? h('section', {}, h('h2', {}, 'Communities'), h('ul.words', {}, places.communities.filter((c) => c.name && c.name !== SOURCES[c.src]).map((c) => h('li', {}, h('button', { type: 'button', onclick: () => narrow({ words: `in:${/\s/.test(c.name) ? `"${c.name}"` : c.name}` }) }, c.name, h('span', {}, num(c.items))))))) : null,
    rows.total > 4 ? compare(fresh) : null,
    rows.sources.some(([s]) => s === 'youtube') ? h('p.quiet-note', {}, 'YouTube\'s rules don\'t allow statistics from its comments, so they\'re left out of the numbers here.') : null,
    !rows.total && !busy ? h('p.quiet-note', {}, 'There\'s nothing to sum up yet.') : null));
}

/** The subreddits this search found or was given. One click adds another's posts to these results. */
function subreddits(p, narrow) {
  if (!p.about || !(p.found?.length || p.form?.on?.includes('reddit'))) return null;
  const mine = p.batches.filter((b) => b.source === 'reddit' && b.recipe && !b.recipe.whole);
  const has = new Map(mine.flatMap((b) => String(b.recipe.subs || '').split(',').concat(b.subs ?? []).filter(Boolean).map((n) => [n, b])));
  const base = { ...(mine[0]?.recipe ?? { words: p.about, ...period(p.form?.when ?? '365'), max: 300, replies: true }) };
  const all = [...(p.found ?? []).slice(0, 14), ...[...has.keys()].filter((n) => !p.found?.some((s) => s.name === n)).map((name) => ({ name }))];
  return h('section', {}, h('h2', {}, 'Subreddits'), h('ul.words', {}, all.map((s) => {
    const batch = has.get(s.name);
    return h('li', {}, h('button', { type: 'button', class: batch && !batch.waiting ? '' : 'off', disabled: !!batch?.waiting, title: batch?.waiting ? 'Its posts are added when the Reddit archive is back' : batch ? `Show only r/${s.name}` : `Add r/${s.name} to these results`, onclick: () => { if (batch) narrow({ words: `in:${s.name}` }); else addSubreddit(s.name, base); } }, batch ? '' : '+ ', `r/${s.name}`, batch?.waiting ? h('span', {}, 'waiting') : s.members ? h('span', {}, members(s.members)) : null));
  }), h('li', {}, h('button.link.add', { type: 'button', onclick: async () => { const name = cleanSub((await promptBox('Add a subreddit', 'Name', '', 'Add') ?? '').trim()); if (name && !has.has(name)) addSubreddit(name, base); } }, 'Add one'))));
}

let compareOpen = false;
/** Two or more names side by side. */
function compare(fresh) {
  const out = h('div');
  const input = h('input', { id: 'names', type: 'text', value: app.project.names.join(', '), placeholder: 'Name one, name two', autocomplete: 'off' });
  const run = async () => {
    const names = app.project.names;
    if (!names.length) { fill(out); return; }
    const r = await ask('compare', { q: narrowed(), names });
    if (!fresh()) return;
    fill(out, h('div.scroll', {}, h('table', {}, h('thead', {}, h('tr', {}, ['Name', 'People', 'Mentions', 'Positive', 'Negative'].map((t, i) => h(i ? 'th.num' : 'th', {}, t)))),
      h('tbody', {}, r.rows.map((x) => h('tr', {}, h('td', {}, x.name), [x.voices, x.items, x.positive, x.negative].map((n) => h('td.num', {}, num(n)))))))),
      h('p.quiet-note', {}, 'Positive and negative are judged by the words around each mention. Treat small differences as noise.'));
  };
  return h('details.compare', { open: compareOpen, ontoggle: (e) => { compareOpen = e.target.open; if (compareOpen && !out.childElementCount) run(); } }, h('summary', {}, 'Compare names'),
    h('form.inline', { onsubmit: async (e) => { e.preventDefault(); app.project.names = input.value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 6); await save(); run(); } }, h('label.sr', { for: 'names' }, 'Names to compare, separated by commas'), input, h('button.btn.plain', {}, 'Compare')), out);
}


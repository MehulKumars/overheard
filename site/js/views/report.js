// A written summary with a numbered source for every quote.
import { h, fill, num, count, download, copy, slug, toast, icon } from '../dom.js';
import { app, ask, narrowed, save } from '../state.js';
import { host } from '../host.js';

// Reddit's rules don't let an app hand out its posts in bulk, so inside Reddit a report is a summary with quotes and links.
const LENGTHS = [[4000, 'Short (3,000 words)'], [12000, 'Medium (9,000 words)'], [30000, 'Long (22,000 words)'], [80000, 'Very long (60,000 words)'], [180000, 'As long as an AI can take (130,000 words)']].slice(0, host.reddit ? 2 : 5);
const SECTIONS = { signals: 'Quotes by kind', themes: 'What comes up most', compare: 'Side by side', links: 'Sites and tools', threads: 'Whole conversations' };
const PROMPTS = {
  none: ['Copy just the report', ''],
  summary: ['Copy with: summarise this', 'Below is a report of what people said online. Summarise the main points for someone who hasn\'t read it. Separate what many people said from what one or two said, cite sources by their number in square brackets, and say plainly where the evidence is thin or one-sided.'],
  ideas: ['Copy with: find product ideas', 'Below is a report of what people said online. List the unmet needs it shows, strongest first. For each one give the evidence with source numbers, what people do today instead, whether anyone mentions paying, and what would have to be true for a product to work. Say which needs only one or two people raised.'],
  decide: ['Copy with: recommend one', 'Below is a report of what people said online about some options. Tell me which one suits which kind of person and why, citing source numbers. List the drawbacks people reported for each, and what you\'d still want to check first-hand.'],
  words: ['Copy with: collect their wording', 'Below is a report of what people said online. Collect the exact words and phrases people use for their problem, what they want, and what puts them off. Quote them verbatim with source numbers, and don\'t polish them.'],
};

let optionsOpen = false;

export default async function view(el, fresh) {
  const p = app.project;
  const o = p.brief;
  o.budget ??= 12000; o.sections ??= Object.keys(SECTIONS); o.scrub ??= true; o.prompt ??= 'none';
  const out = h('div'), facts = h('p.quiet-note', { 'aria-live': 'polite' });
  let made = null, raw = false, turn = 0;

  const make = async () => {
    const mine = ++turn;
    out.classList.add('busy');
    const r = await ask('dossier', { options: { title: o.title || p.name, question: o.question ?? '', q: narrowed(), budget: o.budget, scrub: o.scrub, sections: ['pins', ...o.sections], names: p.names, mute: p.mute, pins: p.pins.map(({ id, text, note }) => ({ id, text, note })) } });
    if (mine !== turn || !fresh()) return;
    made = r;
    out.classList.remove('busy');
    facts.textContent = `${count(r.quotes, 'quote')} from ${count(r.sources, 'source')}, about ${num(r.tokens)} tokens.${r.left_out ? ` ${count(r.left_out, 'item')} left out for containing instructions aimed at AI tools.` : ''}`;
    show();
  };
  const show = () => fill(out, raw ? h('pre.raw', { tabindex: 0 }, made.markdown) : render(made.markdown));
  let timer;
  const change = (now) => { save(); clearTimeout(timer); timer = setTimeout(make, now ? 0 : 400); };
  const full = () => (o.prompt !== 'none' ? `${PROMPTS[o.prompt][1]}\n\n---\n\n${made.markdown}` : made.markdown);

  // Quotes kept earlier come back as references. Their words are read afresh.
  for (const x of p.pins) if (!x.text && !x.heading) { const c = (await ask('thread', { id: x.id })).items.find((i) => i.focus); if (c) x.text = c.text.map((s) => s.t).join('').slice(0, 600) || c.title.map((s) => s.t).join(''); }

  const kept = h('div');
  const drawKept = () => fill(kept, p.pins.length ? h('details', { open: true }, h('summary', {}, `Quotes you kept (${p.pins.length})`), h('ul.kept', {}, p.pins.map((x, i) => h('li', {},
    h('p', {}, (x.text || x.heading || x.id).slice(0, 160)),
    h('label.sr', { for: `pin-${i}` }, 'Note'), h('input', { id: `pin-${i}`, type: 'text', value: x.note, placeholder: 'Why it matters (optional)', oninput: (e) => { x.note = e.target.value; change(); } }),
    h('div.cluster', {}, i > 0 && h('button.link', { type: 'button', onclick: () => { [p.pins[i - 1], p.pins[i]] = [p.pins[i], p.pins[i - 1]]; drawKept(); change(true); } }, 'Move up'), h('button.link', { type: 'button', onclick: () => { p.pins.splice(i, 1); drawKept(); change(true); } }, 'Remove')))))) : null);
  drawKept();
  const tick = (label, on, set) => h('label', {}, h('input', { type: 'checkbox', checked: on, onchange: (e) => { set(e.target.checked); change(true); } }), label);

  fill(el, h('div.page', {},
    h('a.crumb', { href: '#/results' }, icon('back'), 'Back to the posts'),
    h('div.apart', {},
      h('div.cluster', {},
        h('select', { id: 'b-len', 'aria-label': 'Length', onchange: (e) => { o.budget = Number(e.target.value); change(true); } }, LENGTHS.map(([v, t]) => h('option', { value: v, selected: v === o.budget }, t))),
        host.reddit ? null : h('select', { id: 'b-prompt', 'aria-label': 'Copy it with', onchange: (e) => { o.prompt = e.target.value; save(); } }, Object.entries(PROMPTS).map(([k, [t]]) => h('option', { value: k, selected: k === o.prompt }, t)))),
      h('div.cluster', {}, h('button.btn', { type: 'button', onclick: async () => { if (made) toast((await copy(full())) ? 'Copied.' : host.reddit ? 'The browser blocked copying. Select the text and copy it instead.' : 'The browser blocked copying. Use Download instead.'); } }, 'Copy'), host.reddit ? null : h('button.btn.plain', { type: 'button', onclick: () => made && download(`${slug(o.title || p.name)}-report.md`, full(), 'text/markdown') }, 'Download'), host.reddit ? null : h('button.btn.plain', { type: 'button', onclick: () => print() }, 'Print'))),
    h('details', { open: optionsOpen, ontoggle: (e) => { optionsOpen = e.target.open; } }, h('summary', {}, 'Change what\'s in it'), h('div.more', {},
      h('div.field', {}, h('label', { for: 'b-title' }, 'Title'), h('input', { id: 'b-title', type: 'text', value: o.title ?? '', placeholder: p.name, oninput: (e) => { o.title = e.target.value; change(); } })),
      h('div.field', {}, h('label', { for: 'b-q' }, 'The question you\'re answering'), h('input', { id: 'b-q', type: 'text', value: o.question ?? '', placeholder: 'Optional', oninput: (e) => { o.question = e.target.value; change(); } })),
      h('div.ticks.full', {}, Object.entries(SECTIONS).map(([k, t]) => tick(t, o.sections.includes(k), (on) => { o.sections = on ? [...o.sections, k] : o.sections.filter((x) => x !== k); })), tick('Hide emails, phone numbers and handles', o.scrub, (on) => { o.scrub = on; })))),
    kept,
    h('div.apart', {}, facts, h('button.link', { type: 'button', onclick: (e) => { raw = !raw; e.currentTarget.textContent = raw ? 'Show formatted' : 'Show Markdown'; if (made) show(); } }, 'Show Markdown')),
    out));
  await make();
}

/** Format the brief for reading. Builds elements directly, so nothing in a quote can act as markup. */
function render(md) {
  const root = h('div.md');
  const lines = md.split('\n');
  const inline = (s) => s.split(/(\*\*[^*]+\*\*|<https?:\/\/[^>\s]+>|`[^`]+`)/).map((x) => (x.startsWith('**') ? h('b', {}, x.slice(2, -2)) : x.startsWith('<http') ? h('a', { href: x.slice(1, -1), target: '_blank', rel: 'noopener noreferrer nofollow' }, 'link') : x.startsWith('`') && x.length > 2 ? h('code', {}, x.slice(1, -1)) : x));
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const head = /^(#{1,3}) (.*)/.exec(l);
    if (head) { root.append(h(`h${head[1].length}`, {}, head[2])); i++; continue; }
    if (l.startsWith('>')) {
      const block = [];
      while (i < lines.length && lines[i].startsWith('>')) block.push(lines[i++].slice(1).trim());
      const src = block.pop();
      while (block.length && !block.at(-1)) block.pop();
      root.append(h('blockquote', {}, block.join('\n').split(/\n{2,}/).map((t) => h('p', {}, t)), h('p.src', {}, src)));
      continue;
    }
    if (l.startsWith('|')) {
      const rows = [];
      while (i < lines.length && lines[i].startsWith('|')) rows.push(lines[i++].slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|')));
      const [first, , ...rest] = rows;
      root.append(h('div.scroll', {}, h('table', {}, h('thead', {}, h('tr', {}, first.map((c, k) => h(k ? 'th.num' : 'th', {}, c)))), h('tbody', {}, rest.map((r) => h('tr', {}, r.map((c, k) => h(k ? 'td.num' : 'td', {}, c))))))));
      continue;
    }
    if (l.startsWith('- ')) { const items = []; while (i < lines.length && lines[i].startsWith('- ')) items.push(lines[i++].slice(2)); root.append(h('ul', {}, items.map((t) => h('li', {}, inline(t))))); continue; }
    if (/^\[\d+\] /.test(l)) { const items = []; while (i < lines.length && /^\[\d+\] /.test(lines[i])) items.push(lines[i++].trim()); root.append(h('div.refs', {}, items.map((t) => h('p', {}, inline(t))))); continue; }
    root.append(h('p', {}, inline(l)));
    i++;
  }
  return root;
}

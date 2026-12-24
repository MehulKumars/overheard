import { h, fill, num, count, download, copy, slug, toast } from '../dom.js';
import { app, save } from '../state.js';

const LENGTHS = [[4000, 'Short, about 3,000 words'], [12000, 'Medium, about 9,000 words'], [30000, 'Long, about 22,000 words'], [80000, 'Very long, about 60,000 words'], [180000, 'Everything that fits in 180,000 tokens']];
const SECTIONS = { signals: 'Quotes by signal', themes: 'What comes up most', compare: 'Side by side', links: 'Sites and tools', threads: 'Whole conversations' };
const PROMPTS = {
  none: ['Just the brief', ''],
  summary: ['Ask for a summary', 'Below is a brief of what people said online. Summarise the main points for someone who hasn\'t read it. Separate what many people said from what one or two said, cite sources by their number in square brackets, and say plainly where the evidence is thin or one-sided.'],
  ideas: ['Ask for product ideas', 'Below is a brief of what people said online. List the unmet needs it shows, strongest first. For each one give the evidence with source numbers, what people do today instead, whether anyone mentions paying, and what would have to be true for a product to work. Say which needs only one or two people raised.'],
  decide: ['Ask for a recommendation', 'Below is a brief of what people said online about some options. Tell me which one suits which kind of person and why, citing source numbers. List the drawbacks people reported for each, and what you\'d still want to check first-hand.'],
  words: ['Ask for the words people use', 'Below is a brief of what people said online. Collect the exact words and phrases people use for their problem, what they want, and what puts them off. Quote them verbatim with source numbers, and don\'t polish them.'],
};

export default async function view(el, fresh) {
  const p = app.project;
  const o = p.brief;
  o.budget ??= 12000; o.sections ??= Object.keys(SECTIONS); o.scrub ??= true; o.prompt ??= 'none';
  const out = h('div.sheet'), facts = h('p.soft', { 'aria-live': 'polite' });
  let made = null, raw = false, turn = 0;

  const make = async () => {
    const mine = ++turn;
    out.classList.add('busy');
    const r = await app.engine.call('dossier', { options: { title: o.title || p.name, question: o.question ?? '', q: app.q, budget: o.budget, scrub: o.scrub, sections: ['pins', ...o.sections], names: p.names, mute: p.mute, pins: p.pins.map(({ id, text, note }) => ({ id, text, note })) } });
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

  const pins = h('div.stack');
  const drawPins = () => fill(pins, h('h2', {}, 'Your evidence'), p.pins.length ? p.pins.map((x, i) => h('div.stack', { style: { gap: '.25rem', 'padding-bottom': '.75rem', 'border-bottom': '1px solid var(--rule)' } },
    h('p.said', { style: { 'font-size': '1rem' } }, (x.text || x.heading || x.id).slice(0, 160)),
    h('label.sr', { for: `pin-${i}` }, 'Note'), h('input', { id: `pin-${i}`, type: 'text', value: x.note, placeholder: 'Why does this matter?', oninput: (e) => { x.note = e.target.value; change(); } }),
    h('div.row', {}, i > 0 && h('button.link', { type: 'button', onclick: () => { [p.pins[i - 1], p.pins[i]] = [p.pins[i], p.pins[i - 1]]; drawPins(); change(true); } }, 'Move up'), h('button.link', { type: 'button', onclick: () => { p.pins.splice(i, 1); drawPins(); change(true); } }, 'Remove'))))
    : h('p.soft', {}, 'Press “Add to brief” on any quote to put it here, at the top of the brief.'));
  drawPins();

  const data = async (format, type) => { const bytes = await app.engine.call('export', { q: app.q, format, scrub: o.scrub }); download(`${slug(p.name)}.${format}`, new Blob([bytes], { type })); };
  const tick = (label, on, set) => h('label.tick', {}, h('input', { type: 'checkbox', checked: on, onchange: (e) => { set(e.target.checked); change(true); } }), label);

  fill(el,
    h('header', {}, h('h1', {}, 'Brief'), h('p.soft', {}, 'A cited summary of the evidence, ready to read, send, or hand to an AI tool.')),
    h('div.two', {},
      h('div.stack.wide', {},
        h('div.stack', {},
          h('div.field', {}, h('label', { for: 'b-title' }, 'Title'), h('input', { id: 'b-title', type: 'text', value: o.title ?? '', placeholder: p.name, oninput: (e) => { o.title = e.target.value; change(); } })),
          h('div.field', {}, h('label', { for: 'b-q' }, 'The question you\'re answering'), h('textarea', { id: 'b-q', rows: 2, value: o.question ?? '', oninput: (e) => { o.question = e.target.value; change(); } })),
          h('div.field', {}, h('label', { for: 'b-len' }, 'Length'), h('select', { id: 'b-len', onchange: (e) => { o.budget = Number(e.target.value); change(true); } }, LENGTHS.map(([v, t]) => h('option', { value: v, selected: v === o.budget }, t)))),
          h('fieldset', {}, h('legend', {}, 'Include'), h('div.stack', { style: { gap: '.5rem' } }, Object.entries(SECTIONS).map(([k, t]) => tick(t, o.sections.includes(k), (on) => { o.sections = on ? [...o.sections, k] : o.sections.filter((x) => x !== k); })), tick('Hide emails, phone numbers and handles', o.scrub, (on) => { o.scrub = on; })))),
        pins,
        h('div.stack', {}, h('h2', {}, 'The data behind it'), h('p.soft.small', {}, app.q ? 'Everything that matches your filter.' : 'Everything in this project.'), h('div.row', {}, h('button.btn.quiet.slim', { type: 'button', onclick: () => data('csv', 'text/csv') }, 'CSV'), h('button.btn.quiet.slim', { type: 'button', onclick: () => data('json', 'application/json') }, 'JSON'), h('button.btn.quiet.slim', { type: 'button', onclick: () => data('jsonl', 'application/x-ndjson') }, 'JSONL')))),
      h('div.stack', {},
        h('div.row', {},
          h('div.field', { style: { flex: '1 1 12rem' } }, h('label', { for: 'b-prompt' }, 'Copy it with'), h('select', { id: 'b-prompt', onchange: (e) => { o.prompt = e.target.value; save(); } }, Object.entries(PROMPTS).map(([k, [t]]) => h('option', { value: k, selected: k === o.prompt }, t)))),
          h('div.row', { style: { 'align-self': 'end' } }, h('button.btn', { type: 'button', onclick: async () => { if (made) toast((await copy(full())) ? 'Copied.' : 'The browser blocked copying. Use Download instead.'); } }, 'Copy'), h('button.btn.quiet', { type: 'button', onclick: () => made && download(`${slug(o.title || p.name)}.md`, full(), 'text/markdown') }, 'Download'), h('button.btn.quiet', { type: 'button', onclick: () => print() }, 'Print'))),
        h('div.row.apart', {}, facts, h('button.link', { type: 'button', onclick: (e) => { raw = !raw; e.currentTarget.textContent = raw ? 'Show formatted' : 'Show Markdown'; if (made) show(); } }, 'Show Markdown')),
        out)));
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
    if (head) { root.append(h(`h${Math.min(3, head[1].length + 1)}`, {}, head[2])); i++; continue; }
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

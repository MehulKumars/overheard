// Small helpers for building the page. Text always goes in as text, never as HTML.

export function h(tag, props = {}, ...kids) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = [el.className, v].filter(Boolean).join(' ');
    else if (k === 'style') for (const [a, b] of Object.entries(v)) el.style.setProperty(a, b);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'open' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}

function add(el, kids) {
  for (const k of kids.flat(Infinity)) if (k != null && k !== false && k !== '') el.append(k instanceof Node ? k : String(k));
}

export function fill(el, ...kids) { el.replaceChildren(); add(el, kids); return el; }

const NS = 'http://www.w3.org/2000/svg';
export function svg(tag, props = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props)) if (v != null && v !== false) { if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v); }
  add(el, kids);
  return el;
}

const nf = new Intl.NumberFormat('en');
export const num = (n) => nf.format(n ?? 0);
export const count = (n, one, many = one + 's') => `${num(n)} ${n === 1 ? one : many}`;

const df = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const day = (sec) => (sec > 0 ? df.format(new Date(sec * 1000)) : 'undated');

export function ago(ms) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return df.format(new Date(ms));
}

/** Render the engine's marked-up text: [{t: "plain"}, {t: "marked", m: "complaint"}]. */
export function marked(segments) {
  return (segments ?? []).map((s) => (s.m ? h('mark', { class: s.m, title: PENS[s.m]?.one }, s.t) : s.t));
}

export const PENS = {
  complaint: { name: 'Complaints', one: 'Complaint', about: 'Something is broken, slow or annoying' },
  request: { name: 'Requests', one: 'Request', about: 'Someone wants something or asks for a recommendation' },
  question: { name: 'Questions', one: 'Question', about: 'Someone is confused or trying to decide' },
  money: { name: 'Money', one: 'Money', about: 'Prices, value, and what people would pay' },
  switching: { name: 'Switching', one: 'Switching', about: 'Moving from one thing to another' },
  workaround: { name: 'Workarounds', one: 'Workaround', about: 'People solving it themselves, usually the clearest sign of an unmet need' },
  praise: { name: 'Praise', one: 'Praise', about: 'What people like and recommend' },
};

export const SOURCES = { reddit: 'Reddit', hackernews: 'Hacker News', stackexchange: 'Stack Exchange', lemmy: 'Lemmy', github: 'GitHub', youtube: 'YouTube', discourse: 'Forum', transcript: 'Transcript', file: 'File' };

let toastTimer;
export function toast(message, action) {
  const box = document.getElementById('toast');
  if (!box) return;
  fill(box, h('span', {}, message), action && h('button.link', { type: 'button', onclick: () => { box.hidden = true; action.run(); } }, action.label));
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, action ? 9000 : 4500);
}

/** Ask before doing something that can't be undone. */
export function confirmBox(title, body, yes, no = 'Cancel') {
  return new Promise((done) => {
    const d = h('dialog.box', { 'aria-labelledby': 'cb-title' },
      h('h2', { id: 'cb-title' }, title), h('p', {}, body),
      h('div.row', {}, h('button.btn', { type: 'button', onclick: () => d.close('yes') }, yes), h('button.btn.quiet', { type: 'button', onclick: () => d.close('') }, no)));
    d.addEventListener('close', () => { done(d.returnValue === 'yes'); d.remove(); });
    document.body.append(d);
    d.showModal();
  });
}

export function promptBox(title, label, value, yes) {
  return new Promise((done) => {
    const input = h('input', { id: 'pb-in', type: 'text', value, maxlength: 80 });
    const d = h('dialog.box', { 'aria-labelledby': 'pb-title' },
      h('form', { method: 'dialog', onsubmit: (e) => { e.preventDefault(); d.close(input.value.trim()); } },
        h('h2', { id: 'pb-title' }, title), h('label', { for: 'pb-in' }, label), input,
        h('div.row', {}, h('button.btn', {}, yes), h('button.btn.quiet', { type: 'button', onclick: () => d.close('') }, 'Cancel'))));
    d.addEventListener('close', () => { done(d.returnValue || null); d.remove(); });
    document.body.append(d);
    d.showModal();
    input.select();
  });
}

export function download(name, data, type = 'text/plain') {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const t = h('textarea', { value: text, style: { position: 'fixed', opacity: 0 } });
    document.body.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  }
}

export const slug = (s) => (s || 'overheard').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'overheard';

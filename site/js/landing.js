// The front page demo: the app's own engine, marking the text as you type.
import { Engine } from './engine.js';
import { fill, h, PENS } from './dom.js';

const box = document.getElementById('live');
const area = box.querySelector('textarea');
const copy = box.querySelector('.copy');
const tally = box.querySelector('.tally');
area.value = copy.textContent;
area.disabled = false;

let engine;
let turn = 0;

function count(counts) {
  fill(tally, Object.entries(PENS).map(([k, p]) => h(`span.pen-${k}`, { style: { '--on': counts[k] ? 1 : 0 } }, p.name, h('b', {}, counts[k] ?? 0))));
}

async function mark() {
  engine ??= new Engine();
  const mine = ++turn;
  const text = area.value;
  try {
    const r = await engine.call('mark', { text: text.slice(0, 20000) });
    if (mine !== turn) return;
    box.classList.remove('fresh');
    // A trailing newline needs something after it, or the copy is one line shorter than the textarea.
    fill(copy, r.text.map((s) => (s.m ? h('mark', { class: s.m }, s.t) : s.t)), '\u200b');
    count(r.counts);
  } catch (e) { box.querySelector('.help').textContent = e.message; }
}

let timer;
area.addEventListener('input', () => {
  // Show the new words at once, then the strokes a moment later.
  fill(copy, area.value, '\u200b');
  clearTimeout(timer);
  timer = setTimeout(mark, 120);
});
area.addEventListener('focus', () => { engine ??= new Engine(); }, { once: true });

// Charts are plain SVG and HTML.
import { h, svg, fill, num } from './dom.js';

const nice = (max) => { const p = 10 ** Math.floor(Math.log10(max || 1)); const m = [1, 2, 5, 10].find((k) => k * p >= max) * p; return Math.max(m, 4); };

/** Lines over time, redrawn to fit whatever width it is given so the text stays readable. */
export function lines(data) {
  const holder = h('div.chart');
  let width = 0;
  const watch = new ResizeObserver(([e]) => { const w = Math.round(e.contentRect.width); if (w && w !== width) { width = w; requestAnimationFrame(() => fill(holder, draw(data, w))); } });
  watch.observe(holder);
  const { labels, series, unit } = data;
  return h('div.stack', {},
    series.length > 1 && h('div.legend', {}, series.map((s, k) => h('span', {}, h('i', { style: { background: `var(--s${k + 1})` } }), s.name))),
    holder,
    h('details', {}, h('summary', {}, 'Show as a table'), h('div.scroll', {}, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, unit[0].toUpperCase() + unit.slice(1)), series.map((s) => h('th.num', {}, s.name)))), h('tbody', {}, labels.map((l, i) => h('tr', {}, h('td', {}, l), series.map((s) => h('td.num', {}, num(s.values[i]))))))))));
}

function draw({ labels, series, unit }, W) {
  const H = W < 500 ? 170 : 200, L = 40, R = 12, T = 12, B = 30;
  const max = nice(Math.max(...series.flatMap((s) => s.values)));
  const x = (i) => L + (labels.length < 2 ? (W - L - R) / 2 : (i * (W - L - R)) / (labels.length - 1));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const color = (k) => `var(--s${k + 1})`;
  const ticks = [0, max / 4, max / 2, (3 * max) / 4, max].filter((t) => Number.isInteger(t));
  const every = Math.max(1, Math.ceil(labels.length / Math.max(2, Math.floor((W - L) / 105))));
  const end = labels.length - 1;
  const line = svg('line', { y1: T, y2: H - B, stroke: 'var(--edge)', 'stroke-width': 1, visibility: 'hidden' });
  const dots = series.map((s, k) => svg('circle', { r: 4.5, fill: color(k), stroke: 'var(--paper)', 'stroke-width': 2, visibility: 'hidden' }));
  const tip = h('div.tip', { hidden: true });
  const chart = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', tabindex: 0, 'aria-label': `Items per ${unit}, ${labels[0]} to ${labels.at(-1)}. Use the left and right arrow keys to read values, or open the table below.` },
    ticks.map((t) => [svg('line', { x1: L, x2: W - R, y1: y(t), y2: y(t), stroke: 'var(--rule)' }), svg('text', { x: L - 8, y: y(t) + 4, 'text-anchor': 'end' }, num(t))]),
    labels.map((l, i) => (i % every === 0 && (i === end || end - i >= every * 0.6) ? svg('text', { x: x(i), y: H - 8, 'text-anchor': i === 0 ? 'start' : i === end ? 'end' : 'middle' }, l) : null)),
    series.length === 1 ? svg('path', { d: `M${x(0)},${y(0)}${series[0].values.map((v, i) => `L${x(i)},${y(v)}`).join('')}L${x(labels.length - 1)},${y(0)}Z`, fill: color(0), opacity: 0.1 }) : null,
    series.map((s, k) => (labels.length < 2 ? svg('circle', { cx: x(0), cy: y(s.values[0]), r: 5, fill: color(k) }) : svg('path', { d: `M${s.values.map((v, i) => `${x(i)},${y(v)}`).join('L')}`, fill: 'none', stroke: color(k), 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }))),
    line, dots);
  let at = -1;
  const show = (i) => {
    at = Math.max(0, Math.min(labels.length - 1, i));
    line.setAttribute('x1', x(at)); line.setAttribute('x2', x(at)); line.setAttribute('visibility', 'visible');
    series.forEach((s, k) => { dots[k].setAttribute('cx', x(at)); dots[k].setAttribute('cy', y(s.values[at])); dots[k].setAttribute('visibility', 'visible'); });
    fill(tip, h('div.soft', {}, labels[at]), series.map((s, k) => h('div', {}, h('i', { style: { display: 'inline-block', width: '.75rem', height: '3px', 'margin-right': '.4rem', 'vertical-align': 'middle', background: color(k) } }), h('b', {}, num(s.values[at])), ' ', s.name)));
    tip.hidden = false;
    const left = (x(at) / W) * 100;
    tip.style.top = '0';
    tip.style.left = left > 60 ? 'auto' : `calc(${left}% + .75rem)`;
    tip.style.right = left > 60 ? `calc(${100 - left}% + .75rem)` : 'auto';
  };
  const hide = () => { tip.hidden = true; for (const el of [line, ...dots]) el.setAttribute('visibility', 'hidden'); };
  const near = (e) => { const b = chart.getBoundingClientRect(); show(Math.round((((e.clientX - b.left) / b.width) * W - L) / ((W - L - R) / Math.max(1, labels.length - 1)))); };
  chart.addEventListener('pointermove', near);
  chart.addEventListener('pointerdown', near);
  chart.addEventListener('pointerleave', hide);
  chart.addEventListener('blur', hide);
  chart.addEventListener('focus', () => show(at < 0 ? labels.length - 1 : at));
  chart.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); show(at + (e.key === 'ArrowLeft' ? -1 : 1)); } });
  return [chart, tip];
}

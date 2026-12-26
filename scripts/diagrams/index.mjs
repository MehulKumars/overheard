// The diagrams that scripts/diagrams.mjs draws. Each is a function that returns its size and its HTML.
// Everything sits on a 1000-pixel-wide sheet, placed by hand. GitHub shows them a little smaller than that.

const at = (x, y, w, h) => `left:${x}px;top:${y}px;width:${w}px;${h ? `height:${h}px` : ''}`;
const box = (x, y, w, h, title, text = '', kind = '') => `<div class="box ${kind}" style="${at(x, y, w, h)}"><b>${title}</b>${text ? `<p>${text}</p>` : ''}</div>`;
const zone = (x, y, w, h, title, kind = '') => `<div class="zone ${kind}" style="${at(x, y, w, h)}"><span>${title}</span></div>`;
const note = (x, y, w, text, kind = '') => `<div class="note ${kind}" style="${at(x, y, w)}">${text}</div>`;

/** A line through some points, with an arrowhead at the end (or at both). Corners are rounded. */
function arrow(points, { both = false, kind = '' } = {}) {
  const r = 9;
  let d = `M${points[0].join(' ')}`;
  points.slice(1).forEach(([x, y], i) => {
    const next = points[i + 2];
    if (!next) { d += `L${x} ${y}`; return; }
    const [px, py] = points[i];
    const back = (ax, ay) => { const l = Math.hypot(ax - x, ay - y) || 1; return `${x + ((ax - x) / l) * r} ${y + ((ay - y) / l) * r}`; };
    d += `L${back(px, py)}Q${x} ${y} ${back(...next)}`;
  });
  return `<path class="${kind}" d="${d}" marker-end="url(#tip)" ${both ? 'marker-start="url(#tip)"' : ''}/>`;
}
const lines = (w, h, all) => `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><marker id="tip" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1 9 5 1 9" fill="none" stroke="context-stroke" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>${all.join('')}</svg>`;

export const page = ({ width, height, body, base }) => `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${base}/css/style.css"><style>
@media (prefers-color-scheme: dark) { :root:not([data-theme=light]) { --page: #0d1117; --fill: #161b22; --edge: #454c56; } }
body { width: ${width}px; height: ${height}px; position: relative; overflow: hidden; font-size: 16px; line-height: 1.4; }
body > * { position: absolute; }
.box { border: 1.5px solid var(--edge); border-radius: 10px; background: var(--page); padding: 12px 15px; display: flex; flex-direction: column; justify-content: center; gap: 3px; box-shadow: none; max-width: none; margin: 0; }
.box b { font-size: 17px; line-height: 1.25; }
.box p { font-size: 15px; line-height: 1.38; }
.box.outside { background: var(--fill); border-color: transparent; }
.box.engine { background: #ffe83d; border-color: transparent; color: #33353a; }
.box.engine b { color: #17181a; }
.box.engine.wide { text-align: center; border-radius: 0; }
.zone { border: 1.5px dashed var(--edge); border-radius: 16px; }
.zone span { position: absolute; left: 18px; top: 13px; font-size: 19px; font-weight: 620; color: var(--ink); letter-spacing: -.01em; }
.zone.quiet { border-color: transparent; background: var(--fill); }
.note { font-size: 14.5px; line-height: 1.35; color: var(--soft); }
.note.mid { text-align: center; }
.note b { font-size: 16px; color: var(--ink); display: block; }
.note.over { background: var(--page); padding: 1px 6px; width: auto !important; white-space: nowrap; }
.guard { width: 12px; border-radius: 4px; background: #ffe83d; }
.shot { border: 1px solid var(--edge); border-radius: 9px; overflow: hidden; background: var(--page); }
.shot img { display: block; width: 100%; }
svg { left: 0; top: 0; pointer-events: none; }
svg path { fill: none; stroke: var(--soft); stroke-width: 1.8; }
</style>${body}`;

/** One engine, three homes. */
function overview() {
  const [W, H] = [1000, 690];
  const col = [0, 344, 688];
  const cw = 312;
  const inner = (i) => col[i] + 16;
  const iw = cw - 32;
  const mid = (i) => col[i] + cw / 2;
  const homes = [
    ['The website', 'The app', 'Search, read and export. Saved only in this browser.', 'Asks each service', 'Straight from your browser, at the pace each one allows.', 'Bluesky, Hacker News, App Store, Lemmy, Stack Exchange, GitHub, YouTube, a Reddit archive', ''],
    ['Inside Reddit', 'The same app, in a post', 'Only your searches are saved, never the posts.', 'A small server', 'Runs on Reddit. Swaps every username for a code.', 'Live Reddit: posts, comments and replies', ''],
    ['AI assistants', 'Seven tools', 'Claude, Cursor, Codex and others. They only read.', 'Asks each service', 'Straight from your computer. Nothing is saved.', 'The same services as the website', ''],
  ];
  const parts = homes.flatMap(([name, use, useText, get, getText, from], i) => [
    zone(col[i], 0, cw, 548, name),
    box(inner(i), 52, iw, 104, use, useText),
    box(inner(i), 414, iw, 104, get, getText),
    box(col[i], 594, cw, 96, from, '', 'outside'),
    note(mid(i) + 12, 178, 90, 'answers'),
    note(mid(i) + 12, 376, 90, 'posts'),
    note(mid(i) + 12, 559, 90, 'replies'),
  ]);
  const paths = [0, 1, 2].flatMap((i) => [arrow([[mid(i), 212], [mid(i), 160]]), arrow([[mid(i), 412], [mid(i), 364]]), arrow([[mid(i), 592], [mid(i), 522]])]);
  return { width: W, height: H, body: `${parts.join('')}
    <div class="box engine wide" style="${at(0, 214, W, 148)};border-radius:14px"><b style="font-size:21px">One engine, the same file in all three</b>
    <p style="max-width:760px;margin:2px auto 0;font-size:16px">Written in Rust and compiled to WebAssembly. It reads every reply and file, checks that each post really names what you searched for, builds a search index, and answers in milliseconds.</p></div>
    ${lines(W, H, paths)}` };
}

/** Every screen, and what takes you from one to the next. */
function pages(shot) {
  const [W, H] = [1000, 836];
  const sw = 288;
  const sh = 180;
  const x = [0, 356, 712];
  const y = [0, 292, 584];
  const cell = (c, r, name, title, text) => `<div class="shot" style="${at(x[c], y[r], sw, sh)}"><img src="${shot(name)}" alt=""></div>${note(x[c] + 2, y[r] + sh + 9, sw, `<b>${title}</b>${text}`)}`;
  const parts = [
    cell(0, 0, 'front', 'Front page', 'What it is, with a search box'),
    cell(1, 0, 'search', 'Search', 'Pick platforms and subreddits'),
    cell(2, 0, 'posts', 'Posts', 'The list, and one conversation'),
    cell(0, 1, 'whole', 'Whole subreddits', 'Every post and reply between two dates'),
    cell(1, 1, 'files', 'Open files', 'Archives, exports, spreadsheets'),
    cell(2, 1, 'overview', 'Overview', 'What people say, and when'),
    cell(0, 2, 'settings', 'Settings', 'Opens from the top of every screen'),
    cell(1, 2, 'video', 'Video into notes', 'Pictures beside the transcript'),
    cell(2, 2, 'report', 'Report', 'Quotes with numbered sources'),
  ];
  const cx = x.map((v) => v + sw / 2);
  const mid = y.map((v) => v + sh / 2);
  const paths = [
    arrow([[x[0] + sw + 6, mid[0]], [x[1] - 6, mid[0]]]),
    arrow([[x[1] + sw + 6, mid[0]], [x[2] - 6, mid[0]]]),
    // Below Search: whole subreddits to the left, files straight down.
    arrow([[cx[1], y[0] + sh + 58], [cx[1], y[1] - 6]]),
    arrow([[cx[1], y[0] + sh + 84], [cx[0], y[0] + sh + 84], [cx[0], y[1] - 6]]),
    // Files open in Posts.
    arrow([[x[1] + sw + 6, mid[1]], [x[1] + sw + 34, mid[1]], [x[1] + sw + 34, mid[0] + 44], [x[2] - 6, mid[0] + 44]]),
    arrow([[cx[2], y[0] + sh + 58], [cx[2], y[1] - 6]]),
    arrow([[cx[2], y[1] + sh + 58], [cx[2], y[2] - 6]]),
    arrow([[cx[1], y[1] + sh + 58], [cx[1], y[2] - 6]]),
  ];
  return { width: W, height: H, body: parts.join('') + lines(W, H, paths) };
}

/** What comes in from strangers, and the three barriers it passes. */
function security() {
  const [W, H] = [1000, 640];
  const guard = (gx, gy, h) => `<div class="guard" style="left:${gx}px;top:${gy}px;height:${h}px"></div>`;
  const parts = [
    zone(0, 0, 212, 640, 'Outside', 'quiet'),
    zone(262, 0, 476, 640, 'Your browser'),
    zone(788, 0, 212, 640, 'What you take away', 'quiet'),
    box(16, 62, 180, 116, 'Services', 'Posts and replies that anyone could have written'),
    box(16, 230, 180, 96, 'Files', 'Archives and pages you open'),
    box(16, 378, 180, 96, 'Links', 'To Overheard, from other sites'),
    box(292, 54, 416, 76, 'Saved here', 'Your searches, kept quotes and YouTube key'),
    box(292, 196, 416, 136, 'The page', 'Draws everything people wrote as plain text, never as HTML. Runs no script but its own. A link can fill in a search but can’t start one.'),
    box(292, 424, 416, 186, 'The engine', 'Sealed WebAssembly with two ways out: read the file you chose, and report a crash. It can’t reach the network or the page. It turns usernames into codes, strips hidden characters and limits how far a file can unpack.', 'engine'),
    box(804, 62, 180, 116, 'Reports', 'Emails, phone numbers and @names removed'),
    box(804, 214, 180, 136, 'For AI tools', 'Posts recognised as orders to AI left out'),
    box(804, 386, 180, 96, 'Spreadsheets', 'Formulas switched off'),
    guard(256, 62, 412), guard(732, 62, 420),
    note(20, 502, 176, '<b>First barrier</b>The browser blocks every address that isn’t on Overheard’s list.'),
    note(806, 508, 180, '<b>Last barrier</b>Each kind of export has its own check.'),
    note(402, 366, 80, 'posts'), note(594, 366, 90, 'answers'),
  ];
  const paths = [
    arrow([[290, 232], [232, 232], [232, 120], [198, 120]], { both: true }),
    arrow([[198, 278], [290, 278]]),
    arrow([[198, 426], [232, 426], [232, 308], [290, 308]]),
    arrow([[500, 132], [500, 194]], { both: true }),
    arrow([[390, 334], [390, 422]]), arrow([[582, 422], [582, 334]]),
    arrow([[710, 262], [768, 262], [768, 120], [802, 120]]),
    arrow([[710, 282], [802, 282]]),
    arrow([[710, 302], [768, 302], [768, 434], [802, 434]]),
  ];
  return { width: W, height: H, body: parts.join('') + lines(W, H, paths) };
}

/** The website's own parts, and what they pass to each other. */
function website() {
  const [W, H] = [1000, 470];
  const parts = [
    zone(0, 0, 716, 470, 'In your browser'),
    box(24, 58, 292, 92, 'Screens', 'Draw answers. views/*.js'),
    box(400, 58, 292, 92, 'Starting a search', 'Topic, platforms, subreddits. search.js'),
    box(400, 208, 292, 92, 'Collecting', 'One reply at a time. collect.js'),
    box(400, 358, 292, 92, 'Asking each service', 'Politely, and in turn. sources.js'),
    box(24, 204, 292, 100, 'The engine', 'In a worker, so the page never freezes. engine.wasm', 'engine'),
    box(24, 358, 292, 92, 'Saved', 'Compressed, in IndexedDB. store.js'),
    box(792, 338, 208, 132, 'Eight services', 'Each one asked straight from your browser', 'outside'),
    note(344, 78, 60, 'Search'), note(182, 168, 150, 'questions, answers'), note(334, 228, 50, 'posts'), note(558, 320, 100, 'replies'), note(720, 380, 68, 'requests', 'mid'),
  ];
  const paths = [
    arrow([[318, 104], [398, 104]]),
    arrow([[546, 152], [546, 206]]),
    arrow([[546, 302], [546, 356]], { both: true }),
    arrow([[398, 254], [318, 254]]),
    arrow([[170, 152], [170, 202]], { both: true }),
    arrow([[398, 280], [360, 280], [360, 404], [318, 404]], { both: true }),
    arrow([[694, 404], [790, 404]], { both: true }),
  ];
  return { width: W, height: H, body: parts.join('') + lines(W, H, paths) };
}

export const DIAGRAMS = { overview, website, pages, security };

import { h, fill, toast, count, download, slug } from '../dom.js';
import { app, go as show, newProject, save as keep } from '../state.js';
import { openProject, free } from '../projects.js';
import { importFiles } from '../collect.js';

const clock = (t) => { const s = Math.floor(t); const p = (n) => String(n).padStart(2, '0'); return s >= 3600 ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`; };

let shots = [];
let meta = { title: '', url: '', transcript: '' };
let job = null;

export default async function view(el) {
  const grid = h('div.shots');
  const status = h('p', { 'aria-live': 'polite' });
  const bar = h('progress', { max: 1, value: 0, hidden: true, 'aria-label': 'Reading the video' });
  const save = h('div.row', { hidden: true });
  const file = h('input', { id: 'v-file', type: 'file', accept: 'video/*' });
  const sense = h('input', { id: 'v-sense', type: 'range', min: 4, max: 40, value: 12, 'aria-describedby': 'v-sense-help' });
  const text = h('textarea', { id: 'v-text', rows: 6, value: meta.transcript, placeholder: '0:00 Welcome back\n0:05 Today we\'re looking at…', oninput: (e) => { meta.transcript = e.target.value; } });
  const title = h('input', { id: 'v-title', type: 'text', value: meta.title, oninput: (e) => { meta.title = e.target.value; } });
  const url = h('input', { id: 'v-url', type: 'url', value: meta.url, placeholder: 'https://www.youtube.com/watch?v=…', oninput: (e) => { meta.url = e.target.value; } });
  const tfile = h('input', { id: 'v-tfile', type: 'file', accept: '.srt,.vtt,.txt', onchange: async (e) => { const f = e.target.files[0]; if (f) { text.value = meta.transcript = await f.text(); toast('Transcript loaded.'); } } });
  const go = h('button.btn', { type: 'submit' }, 'Find the screens');

  const draw = () => {
    fill(grid, shots.map((s) => h('button', { type: 'button', class: s.off ? 'off' : '', 'aria-pressed': String(!s.off), 'aria-label': `Screen at ${clock(s.t)}, ${s.off ? 'left out' : 'kept'}`, onclick: () => { s.off = !s.off; draw(); } }, h('img', { src: s.src, alt: '' }), h('span.small', {}, clock(s.t), s.off ? ' left out' : ''))));
    const kept = shots.filter((s) => !s.off).length;
    save.hidden = !shots.length;
    fill(save, h('button.btn', { type: 'button', onclick: () => pack(), disabled: !kept }, `Download notes and ${count(kept, 'screen')}`), h('span.small.soft', {}, 'Click a screen to leave it out.'));
  };

  const pack = async () => {
    const kept = shots.filter((s) => !s.off);
    const files = kept.map((s, i) => ({ t: s.t, file: `screens/${String(i + 1).padStart(3, '0')}_${clock(s.t).replaceAll(':', '-')}.jpg`, bytes: s.bytes }));
    const notes = await app.engine.call('video_notes', { ...meta, frames: files.map(({ t, file: f }) => ({ t, file: f })) });
    const md = new TextEncoder().encode(notes.markdown);
    const parts = [{ name: 'notes.md', bytes: md }, ...files.map((f) => ({ name: f.file, bytes: f.bytes }))];
    const all = new Uint8Array(parts.reduce((n, p) => n + p.bytes.length, 0));
    let at = 0;
    for (const p of parts) { all.set(p.bytes, at); at += p.bytes.length; }
    const zip = await app.engine.call('zip', { files: parts.map((p) => ({ name: p.name, size: p.bytes.length })) }, { data: all });
    download(`${slug(meta.title || 'video-notes')}.zip`, new Blob([zip], { type: 'application/zip' }));
  };

  const run = async (e) => {
    e.preventDefault();
    if (job) { job.stop = true; return; }
    const f = file.files[0];
    if (!f) { status.textContent = 'Choose a video file first.'; return; }
    const mine = (job = { stop: false });
    if (!meta.title) title.value = meta.title = f.name.replace(/\.[^.]+$/, '');
    for (const s of shots) URL.revokeObjectURL(s.src);
    shots = []; draw();
    go.textContent = 'Stop';
    bar.hidden = false;
    const src = URL.createObjectURL(f);
    const video = h('video', { muted: true, playsinline: true, preload: 'auto' });
    video.muted = true;
    try {
      video.src = src;
      await new Promise((ok, no) => { video.onloadeddata = ok; video.onerror = () => no(new Error('This browser can\'t play that video. MP4 (H.264) and WebM work everywhere.')); });
      if (!video.videoWidth) throw new Error('That file has sound but no picture.');
      // Recordings made in a browser often don't know their own length until you seek past the end.
      if (!Number.isFinite(video.duration)) { video.currentTime = 1e9; await new Promise((ok) => { video.ontimeupdate = ok; setTimeout(ok, 4000); }); }
      const length = Number.isFinite(video.duration) ? video.duration : 0;
      if (!length) throw new Error('That video doesn\'t say how long it is, so it can\'t be stepped through.');
      const step = Math.max(0.5, length / 2400);
      const small = h('canvas', { width: 320, height: Math.max(2, Math.round((320 * video.videoHeight) / video.videoWidth)) });
      const sc = small.getContext('2d', { willReadFrequently: true });
      const scale = Math.min(1, 1280 / video.videoWidth);
      const big = h('canvas', { width: Math.round(video.videoWidth * scale), height: Math.round(video.videoHeight * scale) });
      const bc = big.getContext('2d');
      await app.engine.call('frame_reset');
      for (let t = 0; t < length && !mine.stop; t += step) {
        const at = Math.min(t, Math.max(0, length - 0.05));
        await new Promise((ok) => { const late = setTimeout(ok, 3000); video.onseeked = () => { clearTimeout(late); ok(); }; video.currentTime = at; });
        sc.drawImage(video, 0, 0, small.width, small.height);
        const px = new Uint8Array(sc.getImageData(0, 0, small.width, small.height).data.buffer);
        const { keep } = await app.engine.call('frame', { w: small.width, h: small.height, threshold: sense.value / 100 }, { data: px });
        if (keep) {
          bc.drawImage(video, 0, 0, big.width, big.height);
          const blob = await new Promise((ok) => { big.toBlob(ok, 'image/jpeg', 0.85); });
          shots.push({ t: at, src: URL.createObjectURL(blob), bytes: new Uint8Array(await blob.arrayBuffer()) });
          draw();
        }
        bar.value = t / length;
        status.textContent = `${clock(t)} of ${clock(length)}, ${count(shots.length, 'screen')} so far`;
      }
      status.textContent = shots.length ? `Found ${count(shots.length, 'different screen')}.${mine.stop ? ' Stopped early.' : ''}` : 'The picture never changed enough to keep a screen. Lower the sensitivity setting and try again.';
    } catch (err) { status.textContent = err.message; } finally {
      URL.revokeObjectURL(src); job = null; go.textContent = 'Find the screens'; bar.hidden = true;
    }
  };

  fill(el,
    h('div.stack', { style: { 'margin-bottom': '2rem' } }, h('p', {}, h('a', { href: '#/' }, 'Back to search')), h('h1', {}, 'Turn a video into notes'), h('p.soft', {}, 'You get a picture each time the screen changes, beside what was being said. The video is read on this computer and never uploaded.')),
    h('form.stack.wide', { onsubmit: run },
      h('div.sheet.split', {},
        h('div.stack', {}, h('div.field', {}, h('label', { for: 'v-file' }, 'Video file'), file, h('small', {}, 'A screen recording, webinar, lecture or call you have the right to use')),
          h('div.field', {}, h('label', { for: 'v-sense' }, 'How much must change'), sense, h('small', { id: 'v-sense-help' }, 'Left catches small changes in an app. Right suits talking heads and fast cuts.'))),
        h('div.stack', {}, h('div.field', {}, h('label', { for: 'v-title' }, 'Title'), title), h('div.field', {}, h('label', { for: 'v-url' }, 'Link (optional)'), url, h('small', {}, 'With a YouTube link, each passage points to its moment in the video')))),
      h('div.sheet.stack', {}, h('div.field', {}, h('label', { for: 'v-text' }, 'Transcript (optional)'), text), h('div.row.apart', {}, h('div.field', {}, h('label', { for: 'v-tfile' }, 'or open an .srt or .vtt file'), tfile),
        h('button.btn.quiet.slim', { type: 'button', onclick: async () => { if (!meta.transcript.trim()) { toast('Paste a transcript first.'); return; } if (!(await free())) return; openProject(newProject(meta.title || 'Transcript')); await keep(); await importFiles([new File([meta.transcript], meta.title || 'Transcript')], { title: meta.title, url: meta.url }); show('posts'); } }, 'Search this transcript'))),
      h('div.row', {}, go), status, bar, save, grid));
  draw();
}

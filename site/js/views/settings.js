import { h, fill, toast, confirmBox } from '../dom.js';
import { LIVE } from '../sources.js';
import { store } from '../store.js';

export const theme = {
  get: () => { try { return localStorage.getItem('overheard-theme') ?? 'auto'; } catch { return 'auto'; } },
  apply(t) { if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t; try { localStorage.setItem('overheard-theme', t); } catch { /* private window */ } },
};

export default async function view(el) {
  const key = await store.setting('youtube-key').catch(() => null);
  const used = await navigator.storage?.estimate?.().catch(() => null);
  const keyInput = h('input', { id: 'yk', type: 'password', value: key ?? '', autocomplete: 'off', placeholder: 'None saved' });
  const checks = h('div.runs', {}, LIVE.map((s) => h('div.run', {}, h('p', {}, h('b', {}, s.name)), h('span', {}, 'Not checked yet'))));
  const check = async (e) => {
    e.currentTarget.disabled = true;
    await Promise.all(LIVE.map(async (s, i) => {
      const cell = checks.children[i].lastElementChild;
      cell.textContent = 'Checking…';
      cell.style.color = '';
      try { const r = await s.check({ signal: AbortSignal.timeout(25000), key }); cell.textContent = r.text; if (r.ok === false) cell.style.color = 'var(--bad)'; } catch (err) { cell.textContent = err.name === 'TimeoutError' ? 'No answer.' : err.message; cell.style.color = 'var(--bad)'; }
    }));
    document.getElementById('check').disabled = false;
  };
  fill(el, h('div.home.stack.wide', {},
    h('h1', {}, 'Settings'),
    h('div.stack.wide', {},
      h('section.stack', {}, h('div.row.apart', {}, h('h2', {}, 'Are the platforms answering?'), h('button.btn.quiet.slim', { id: 'check', type: 'button', onclick: check }, 'Check now')), checks),
      h('section.stack', {}, h('h2', {}, h('label', { for: 'theme' }, 'Colours')), h('div', { style: { 'max-width': '14rem' } }, h('select', { id: 'theme', onchange: (e) => theme.apply(e.target.value) }, [['auto', 'Match my device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, t]) => h('option', { value: v, selected: v === theme.get() }, t))))),
      h('section.stack', {}, h('h2', {}, h('label', { for: 'yk' }, 'YouTube API key')), h('div.row', {}, h('div', { style: { flex: '0 1 22rem' } }, keyInput), h('button.btn.quiet', { type: 'button', onclick: async () => { await store.set('youtube-key', keyInput.value.trim() || null); toast(keyInput.value.trim() ? 'Key saved in this browser.' : 'Key removed.'); } }, 'Save key'))),
      h('section.stack', {}, h('h2', {}, 'Your data'),
        h('ul.bullets', {}, h('li', {}, 'Everything is kept in this browser', used?.usage ? `, using ${(used.usage / 1e6).toFixed(used.usage > 1e8 ? 0 : 1)} MB` : '', '. Clearing site data deletes it, so for anything you\'d miss, use More, then Save a backup file.'), h('li', {}, 'Usernames are turned into codes as they arrive. The names themselves are never stored.'), h('li', {}, 'Posts their authors deleted are skipped when the source says so.'), h('li', {}, 'There are no accounts, analytics or cookies. ', h('a', { href: '../privacy.html' }, 'Read the privacy page'), '.')),
        h('div.row', {}, h('button.btn.quiet', { type: 'button', onclick: async () => { if (!(await confirmBox('Delete everything?', 'Every search, setting and key stored by Overheard in this browser will be removed. This can\'t be undone.', 'Delete everything'))) return; try { await store.wipe(); for (const k of ['overheard-project', 'overheard-form']) localStorage.removeItem(k); localStorage.removeItem('overheard-theme'); location.hash = ''; location.reload(); } catch (e) { toast(e.message); } } }, 'Delete everything'))))));
}

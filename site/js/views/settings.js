import { h, fill, toast, confirmBox } from '../dom.js';
import { LIVE } from '../sources.js';
import { within } from '../common.js';
import { store } from '../store.js';
import { host } from '../host.js';

export const theme = {
  get: () => { try { return localStorage.getItem('overheard-theme') ?? 'auto'; } catch { return 'auto'; } },
  apply(t) { if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t; try { localStorage.setItem('overheard-theme', t); } catch { /* private window */ } },
};

export default async function view(el) {
  const key = await store.setting('youtube-key').catch(() => null);
  const used = await navigator.storage?.estimate?.().catch(() => null);
  const keyInput = h('input', { id: 'yk', type: 'password', value: key ?? '', autocomplete: 'off', placeholder: 'None saved' });
  const checks = h('div.full', {}, LIVE.map((s) => h('div.platform', {}, h('b', {}, s.name), h('span.soft', {}, s.about))));
  const check = async (e) => {
    e.currentTarget.disabled = true;
    await Promise.all(LIVE.map(async (s, i) => {
      const cell = checks.children[i].lastElementChild;
      cell.textContent = 'Checking…';
      cell.style.color = '';
      try { const r = await s.check({ signal: within(25000), key }); cell.textContent = r.text; if (r.ok === false) cell.style.color = 'var(--bad)'; } catch (err) { cell.textContent = err.name === 'TimeoutError' ? 'No answer.' : err.message; cell.style.color = 'var(--bad)'; }
    }));
    document.getElementById('check').disabled = false;
  };
  fill(el, h('div.page', {},
    h('h1', {}, 'Settings'),
    host.reddit ? null : h('section', {}, h('div.apart.full', {}, h('h2', {}, 'Platforms'), h('button.btn.plain', { id: 'check', type: 'button', onclick: check }, 'Check they\'re answering')), checks),
    h('section', {}, h('h2', {}, h('label', { for: 'theme' }, 'Colours')), h('div.field', {}, h('select', { id: 'theme', onchange: (e) => theme.apply(e.target.value) }, [['auto', 'Match my device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, t]) => h('option', { value: v, selected: v === theme.get() }, t))))),
    host.reddit ? null : h('section', {}, h('h2', {}, h('label', { for: 'yk' }, 'YouTube key')), h('form.inline', { onsubmit: async (e) => { e.preventDefault(); await store.set('youtube-key', keyInput.value.trim() || null); toast(keyInput.value.trim() ? 'Key saved in this browser.' : 'Key removed.'); } }, keyInput, h('button.btn.plain', {}, 'Save'))),
    h('section', {}, h('h2', {}, 'Your data'),
      h('ul.bullets', {}, host.reddit ? [
        h('li', {}, 'Only your searches are remembered, in this browser. The posts are read from Reddit again each time, so anything deleted there is gone from here too.'),
        h('li', {}, 'Usernames are turned into codes before they reach this page. People are counted, never named.'),
        h('li', {}, 'Nothing is sent anywhere outside Reddit.'),
      ] : [h('li', {}, 'Everything is kept in this browser', used?.usage ? `, using ${(used.usage / 1e6).toFixed(used.usage > 1e8 ? 0 : 1)} MB` : '', '. Clearing site data deletes it, so save a backup of anything you\'d miss.'), h('li', {}, 'Usernames are turned into codes as they arrive. The names themselves are never stored.'), h('li', {}, 'Posts their authors deleted are skipped when the source says so.'), h('li', {}, 'There are no accounts, analytics or cookies. ', h('a', { href: '../privacy.html' }, 'Read the privacy page'), '.')]),
      h('button.btn.plain', { type: 'button', onclick: async () => { if (!(await confirmBox('Delete everything?', 'Every search, setting and key stored by Overheard in this browser will be removed. This can\'t be undone.', 'Delete everything'))) return; try { await store.wipe(); for (const k of ['overheard-project', 'overheard-search', 'overheard-form', 'overheard-theme']) localStorage.removeItem(k); location.hash = ''; location.reload(); } catch (e) { toast(e.message); } } }, 'Delete everything')),
    host.reddit ? null : h('p.quiet-note', {}, h('a', { href: '../' }, 'About Overheard'))));
}

import { h, fill, toast, confirmBox } from '../dom.js';
import { LIVE } from '../sources.js';
import { store } from '../store.js';
import { exportProject, deleteProject, renameProject, openProjectFile } from '../projects.js';

export const theme = {
  get: () => { try { return localStorage.getItem('overheard-theme') ?? 'auto'; } catch { return 'auto'; } },
  apply(t) { if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t; try { localStorage.setItem('overheard-theme', t); } catch { /* private window */ } },
};

export default async function view(el) {
  const key = await store.setting('youtube-key').catch(() => null);
  const used = await navigator.storage?.estimate?.().catch(() => null);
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
  const open = h('input.sr', { id: 'pf', type: 'file', accept: '.json', onchange: (e) => e.target.files[0] && openProjectFile(e.target.files[0]) });
  fill(el,
    h('header', {}, h('h1', {}, 'Settings')),
    h('div.stack.wide', {},
      h('section.stack', {}, h('h2', {}, 'This project'),
        h('p.soft', {}, 'A project file holds the posts, your evidence and your settings. Use it as a backup, or to move to another computer.'),
        h('div.row', {}, h('button.btn.quiet', { type: 'button', onclick: exportProject }, 'Save project file'), h('label.btn.quiet', { for: 'pf' }, 'Open project file'), open, h('button.btn.quiet', { type: 'button', onclick: renameProject }, 'Rename'), h('button.btn.quiet', { type: 'button', onclick: deleteProject }, 'Delete project'))),
      h('section.stack', {}, h('div.row.apart', {}, h('h2', {}, 'Are the sources working?'), h('button.btn.quiet.slim', { id: 'check', type: 'button', onclick: check }, 'Check now')), checks),
      h('section.stack', {}, h('h2', {}, 'Appearance'), h('div.field', { style: { 'max-width': '14rem' } }, h('label', { for: 'theme' }, 'Colours'), h('select', { id: 'theme', onchange: (e) => theme.apply(e.target.value) }, [['auto', 'Match my device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, t]) => h('option', { value: v, selected: v === theme.get() }, t))))),
      h('section.stack', {}, h('h2', {}, 'Your data'),
        h('ul.bullets', {}, h('li', {}, 'Everything is kept in this browser', used?.usage ? `, using ${(used.usage / 1e6).toFixed(used.usage > 1e8 ? 0 : 1)} MB` : '', '. Clearing site data deletes it, so save a project file for anything you\'d miss.'), h('li', {}, 'Usernames are turned into codes as they arrive. The names themselves are never stored.'), h('li', {}, 'Posts their authors deleted are skipped when the source says so.'), h('li', {}, 'There are no accounts, analytics or cookies. ', h('a', { href: '../privacy.html' }, 'Read the privacy page'), '.')),
        h('div.row', {}, h('button.btn.quiet', { type: 'button', onclick: async () => { if (!(await confirmBox('Delete everything?', 'Every project, setting and key stored by Overheard in this browser will be removed. This can\'t be undone.', 'Delete everything'))) return; try { await store.wipe(); localStorage.removeItem('overheard-project'); localStorage.removeItem('overheard-theme'); location.hash = ''; location.reload(); } catch (e) { toast(e.message); } } }, 'Delete everything')))));
}

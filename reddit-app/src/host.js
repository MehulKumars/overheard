// Overheard running inside Reddit, as a Devvit app.
import { navigateTo } from '@devvit/web/client';

export const host = {
  reddit: true,
  start() {
    // Reddit hands the page its login through the address. Overheard uses the address for its own screens, so keep a copy where a reload looks first.
    if (!window.name && location.hash.length > 2 && !location.hash.startsWith('#/')) { try { window.name = decodeURIComponent(location.hash.slice(1)); } catch { /* not ours to fix */ } }
    // Links can't open by themselves in here. Reddit opens them, and asks first when they lead somewhere else.
    document.addEventListener('click', (e) => {
      const a = e.target.closest?.('a[href^="http"]');
      if (a) { e.preventDefault(); navigateTo(a.href); }
    });
    // A frame can be set up so that forms never submit. Handle Enter and the submit buttons here, so searching works either way.
    const submit = (form) => {
      const e = new SubmitEvent('submit', { bubbles: true, cancelable: true });
      if (form.dispatchEvent(e) && form.method === 'dialog') form.closest('dialog')?.close();
    };
    document.addEventListener('click', (e) => {
      const b = e.target.closest?.('button');
      if (b?.form && b.type === 'submit' && !e.defaultPrevented) { e.preventDefault(); submit(b.form); }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && !e.defaultPrevented && e.target.form && e.target.matches('input:not([type=checkbox])')) { e.preventDefault(); submit(e.target.form); }
    });
  },
};

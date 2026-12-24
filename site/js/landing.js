// The front page's search box. The words are handed to the app through this tab's own storage,
// so they never appear in an address, and a link from elsewhere can't start a search.
const ask = document.getElementById('ask');
document.getElementById('go').addEventListener('submit', (e) => {
  e.preventDefault();
  const words = ask.value.trim();
  if (!words) { ask.focus(); return; }
  try { sessionStorage.setItem('overheard-go', words); } catch { /* the app opens with an empty box */ }
  location.href = 'app/';
});
if (matchMedia('(pointer: fine)').matches) ask.focus({ preventScroll: true });

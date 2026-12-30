// First-paint theme sync only. Runs synchronously in <head> after
// <meta name="color-scheme"> so a stored light/dark preference paints before
// the first frame (no white flash). Interactive theme controls and listeners
// live in the deferred site script.
{
  const root = document.documentElement;
  let preference = 'system';
  try {
    const stored = localStorage.getItem('open-theme');
    if (stored === 'light' || stored === 'dark') preference = stored;
  } catch {
    // Storage can be disabled; follow the system preference for this page.
  }
  const dark =
    preference === 'dark' ||
    (preference === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  root.classList.toggle('dark', dark);
  if (preference === 'system') delete root.dataset.theme;
  else root.dataset.theme = preference;
  root.dataset.themeMode = preference;
  root.dataset.js = '1';
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = preference === 'system' ? 'light dark' : preference;
}

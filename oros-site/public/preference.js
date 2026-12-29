{
  // First-frame theme sync only; site-ui.js owns interactions.
  const root = document.documentElement;
  let preference = null;
  try {
    const stored = localStorage.getItem('open-theme');
    preference = stored === 'light' || stored === 'dark' ? stored : null;
  } catch {
    // Privacy settings may limit the preference to this page.
  }
  const dark =
    preference === 'dark' ||
    (preference !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  root.dataset.theme = dark ? 'dark' : 'light';
  root.classList.toggle('dark', dark);
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) meta.content = preference ?? 'light dark';
}

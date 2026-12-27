// openElement theme preference bootstrap.
// Runs synchronously in <head> so a saved dark preference paints dark before
// first paint (no white flash). It is the only eager script; search is deferred.
{
  const root = document.documentElement;
  const storageKey = 'open-theme';
  const system = matchMedia('(prefers-color-scheme: dark)');
  let preference;
  try {
    preference = localStorage.getItem(storageKey);
  } catch {
    // Storage can be disabled; the preference stays in memory for this page.
  }
  const dark = () => preference === 'dark' || (preference !== 'light' && system.matches);
  const apply = () => {
    const isDark = dark();
    root.classList.toggle('dark', isDark);
    root.dataset.theme = isDark ? 'dark' : 'light';
    if (preference !== 'light' && preference !== 'dark') root.dataset.themeMode = 'system';
    else root.dataset.themeMode = preference;
    root.dataset.js = '1';
  };
  apply();
  system.addEventListener('change', apply);
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    const toggle = document.querySelector('[data-theme-toggle]');
    if (!toggle) return;
    const label = () => {
      const zh = root.lang.startsWith('zh');
      const isDark = root.classList.contains('dark');
      return zh
        ? isDark
          ? '切换到浅色模式'
          : '切换到深色模式'
        : isDark
          ? 'Switch to light mode'
          : 'Switch to dark mode';
    };
    toggle.hidden = false;
    toggle.setAttribute('aria-label', label());
    toggle.title = label();
    toggle.addEventListener('click', () => {
      preference = root.classList.contains('dark') ? 'light' : 'dark';
      apply();
      toggle.setAttribute('aria-label', label());
      toggle.title = label();
      try {
        localStorage.setItem(storageKey, preference);
      } catch {
        // Keep the in-memory selection.
      }
    });
  });
}

{
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  let preference;
  try {
    preference = localStorage.getItem('open-theme');
  } catch {
    // Privacy settings may limit the preference to this page.
  }
  const apply = () => {
    const dark = preference === 'dark' || (preference !== 'light' && system.matches);
    root.dataset.theme = dark ? 'dark' : 'light';
    const toggle = document.querySelector('[data-theme-toggle]');
    if (!toggle) return;
    toggle.title = root.lang.startsWith('zh')
      ? dark
        ? '切换到浅色模式'
        : '切换到深色模式'
      : dark
        ? 'Switch to light mode'
        : 'Switch to dark mode';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.hidden = false;
  };
  apply();
  system.addEventListener('change', apply);
  document.addEventListener('DOMContentLoaded', () => {
    apply();
    const results = document.querySelector('pagefind-modal-body');
    if (results) {
      results.append(document.querySelector('#search-help').content.cloneNode(true));
      results.querySelector('.search-slow button').onclick = () => location.reload();
    }
    document.querySelector('[data-theme-toggle]')?.addEventListener('click', () => {
      preference = root.dataset.theme === 'dark' ? 'light' : 'dark';
      apply();
      try {
        localStorage.setItem('open-theme', preference);
      } catch {
        // Keep the in-memory selection.
      }
    });
  });
}

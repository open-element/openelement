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
      // The modal handles Escape before the input can clear its value.
      const modal = document.querySelector('pagefind-modal');
      modal.addEventListener('focusin', (event) => {
        const input = event.target.closest('pagefind-input');
        if (!input) return;
        const search = input.instance;
        search.deregisterShortcut('esc', input);
        search.registerShortcut(
          { label: 'esc', description: search.translate('keyboard_close') },
          input,
        );
      });
      results.append(document.querySelector('#search-help').content.cloneNode(true));
      results.querySelector('pagefind-summary').after(results.querySelector('.search-grouping'));
      for (const button of results.querySelectorAll('.search-help button'))
        button.onclick = () => location.reload();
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

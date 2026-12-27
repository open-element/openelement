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
    // Basecoat's dark variant keys off `html.dark`; keep it in sync with the
    // data attribute and CSS `color-scheme` so tokens and components agree.
    root.classList.toggle('dark', dark);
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
      // A failed dynamic import stays cached until navigation. Restore only
      // the query the reader explicitly asked to retry, once, in this tab.
      // Router swaps the canonical link, and a reload may drop the .html suffix.
      const retryKey = () => 'oros:retry:' + document.querySelector('link[rel="canonical"]').href;
      const retry = results.querySelector('.search-failure button');
      retry.onclick = () => {
        if (!navigator.onLine) return;
        try {
          sessionStorage.setItem(retryKey(), modal.querySelector('input[type=search]').value);
        } catch {
          // Storage can be disabled.
        }
        location.reload();
      };
      try {
        const key = retryKey();
        const query = sessionStorage.getItem(key);
        if (query !== null) {
          sessionStorage.removeItem(key);
          document.querySelector('.pf-trigger-btn').click();
          const input = modal.querySelector('input[type=search]');
          input.value = query;
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      } catch {
        // Search still works without storage.
      }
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

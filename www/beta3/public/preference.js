// openElement theme preference bootstrap.
// Runs synchronously in <head> after <meta name="color-scheme"> so a saved
// preference paints before first paint (no white flash). It is the only eager
// script; search and the small reading enhancements are deferred.
//
// Three states, matching the site's header controls: light, dark and system.
// "system" (or no value) follows prefers-color-scheme; the two-state toggle
// stores the opposite of what is rendered, and returns to system when that
// target already matches the OS preference. The <meta name="color-scheme">
// content mirrors the state; CSS maps it back to the color-scheme property.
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
  const mode = () => (preference === 'light' || preference === 'dark' ? preference : 'system');
  const systemScheme = () => (system.matches ? 'dark' : 'light');
  const isDark = () => {
    const current = mode();
    return current === 'dark' || (current === 'system' && system.matches);
  };
  const apply = () => {
    const current = mode();
    const dark = isDark();
    root.classList.toggle('dark', dark);
    // Only an explicit override is reflected in data-theme; "system" keeps the
    // media-query fallback and the meta element in charge.
    if (current === 'system') delete root.dataset.theme;
    else root.dataset.theme = current;
    root.dataset.themeMode = current;
    root.dataset.js = '1';
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.content = current === 'system' ? 'light dark' : current;
  };
  apply();

  const labels = () => {
    const zh = root.lang.startsWith('zh');
    const dark = root.classList.contains('dark');
    return {
      toggle: zh
        ? dark
          ? '切换到浅色模式'
          : '切换到深色模式'
        : dark
          ? 'Switch to light mode'
          : 'Switch to dark mode',
      system: zh ? '跟随系统主题' : 'Follow system theme',
    };
  };
  const sync = () => {
    const text = labels();
    const toggle = document.querySelector('[data-theme-toggle]');
    const systemButton = document.querySelector('[data-theme-system]');
    if (toggle) {
      toggle.setAttribute('aria-label', text.toggle);
      toggle.title = text.toggle;
    }
    if (systemButton) {
      systemButton.setAttribute('aria-label', text.system);
      systemButton.title = text.system;
      systemButton.setAttribute('aria-pressed', mode() === 'system' ? 'true' : 'false');
    }
  };
  const persist = (next) => {
    preference = next;
    if (next === 'system') {
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // Keep the in-memory selection.
      }
    } else {
      try {
        localStorage.setItem(storageKey, next);
      } catch {
        // Keep the in-memory selection.
      }
    }
    apply();
    sync();
  };
  const toggle = () => {
    // Target = opposite of what is currently rendered. If that target matches
    // the OS preference, the user is returning to System: store nothing.
    const target = root.classList.contains('dark') ? 'light' : 'dark';
    persist(target === systemScheme() ? 'system' : target);
  };

  system.addEventListener('change', () => {
    apply();
    sync();
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== storageKey && event.key !== null) return;
    try {
      preference = localStorage.getItem(storageKey);
    } catch {
      return;
    }
    apply();
    sync();
  });

  const wire = () => {
    apply();
    sync();
    const toggleButton = document.querySelector('[data-theme-toggle]');
    if (toggleButton) toggleButton.addEventListener('click', toggle);
    const systemButton = document.querySelector('[data-theme-system]');
    if (systemButton) systemButton.addEventListener('click', () => persist('system'));
    // Page-local theme buttons (the Theme Sync proof on the homepage) drive
    // the same preference as the header control.
    for (const demo of document.querySelectorAll('[data-theme-demo]')) {
      demo.addEventListener('click', toggle);
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
}

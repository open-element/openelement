// GENERATED FILE — do not edit.
// @license magnet:?xt=urn:btih:d3d9a9a6595521f9666a5e94cc830dab83b65699&dn=expat.txt Expat
// Copyright (c) 2026 openelement author and Zhi
// https://github.com/open-element/openelement/blob/main/LICENSE
// Source: packages/ui/src/theme-contract.ts
// Search intent key: www/app/site-ui/open-search-shared.ts
// Generator: www/tools/generate-theme-init.ts (--check enforces byte equality).
(function () {
  'use strict';
  if (typeof document === 'undefined') return;

  const exports = {};
  const module = { exports: exports };
Object.defineProperty(exports, "__esModule", { value: true });
exports.THEME_STORAGE_KEY = void 0;
exports.isSiteTheme = isSiteTheme;
exports.themePreferenceOf = themePreferenceOf;
exports.readThemePreference = readThemePreference;
exports.persistThemePreference = persistThemePreference;
exports.resolveThemePreference = resolveThemePreference;
exports.resolveSiteTheme = resolveSiteTheme;
exports.applyDocumentTheme = applyDocumentTheme;
exports.THEME_STORAGE_KEY = 'open-theme';
function isSiteTheme(value) {
    return value === 'light' || value === 'dark';
}
function themePreferenceOf(saved) {
    return isSiteTheme(saved) ? saved : 'system';
}
function readThemePreference(host) {
    try {
        const storage = host?.localStorage;
        return themePreferenceOf(storage ? storage.getItem(exports.THEME_STORAGE_KEY) : null);
    }
    catch {
        return 'system';
    }
}
function persistThemePreference(host, preference) {
    try {
        const storage = host?.localStorage;
        if (!storage)
            return false;
        storage.setItem(exports.THEME_STORAGE_KEY, preference);
        return true;
    }
    catch {
        return false;
    }
}
function resolveThemePreference(preference, prefersLight) {
    return preference === 'system' ? (prefersLight ? 'light' : 'dark') : preference;
}
function resolveSiteTheme(saved, prefersLight) {
    return resolveThemePreference(themePreferenceOf(saved), prefersLight);
}
function applyDocumentTheme(root, theme) {
    let changed = false;
    if (root.getAttribute('data-theme') !== theme) {
        root.setAttribute('data-theme', theme);
        changed = true;
    }
    if (root.style && root.style.colorScheme !== theme) {
        root.style.colorScheme = theme;
        changed = true;
    }
    return changed;
}
  const contract = module.exports;

  // The storage read, its normalization (missing/blocked/garbage -> system)
  // and the acceptance rule are the theme contract's. The boot shell is a
  // separate runtime, so it still owns acquiring the storage host (here the
  // global object); it never re-implements the representation itself.
  const preference = contract.readThemePreference(globalThis);

  let prefersLight = false;
  try {
    const matchMedia = globalThis.matchMedia;
    if (typeof matchMedia === 'function') {
      prefersLight = matchMedia.call(globalThis, '(prefers-color-scheme: light)').matches === true;
    }
  } catch {
    // matchMedia may be unavailable or throw in old/embedded WebViews.
  }

  const theme = contract.resolveThemePreference(preference, prefersLight);
  contract.applyDocumentTheme(document.documentElement, theme);

  // The theme control's three-state surface (H3) and the search shortcut's
  // per-platform label (H4) are both first-paint facts: record them here, next
  // to the theme write, so CSS can paint the right state without a post-
  // hydration swap. The mode is the contract's normalized preference, the
  // same value the controller reads back through the same accessor.
  try {
    document.documentElement.dataset.themeMode = preference;
  } catch {
    // The mode marker is presentation only.
  }

  let platform = 'other';
  try {
    const platformName = typeof navigator === 'undefined' ? '' : String(navigator.platform || '');
    const userAgent = typeof navigator === 'undefined' ? '' : String(navigator.userAgent || '');
    if (/Mac|iPhone|iPad|iPod/.test(platformName) || /Macintosh/.test(userAgent)) {
      platform = 'apple';
    }
  } catch {
    // Fall back to the portable shortcut label.
  }
  try {
    document.documentElement.dataset.platform = platform;
  } catch {
    // The platform marker is presentation only.
  }

  // The rendered search button is interactive before the module entry can
  // start framework replay. Retain only the intent on that particular host.
  if (typeof customElements !== 'undefined' && !customElements.get('open-search')) {
    const intent = Symbol.for("openelement.site.search-open-intent");
    const rememberSearch = (event) => {
      if (!event.isTrusted || event.button !== 0 || customElements.get('open-search')) return;
      const trigger = event.target instanceof Element && event.target.closest('button[part="trigger"]');
      const host = trigger && trigger.closest('open-search');
      if (host) host[intent] = true;
    };
    document.addEventListener('click', rememberSearch, true);
    customElements.whenDefined('open-search').then(() => {
      document.removeEventListener('click', rememberSearch, true);
    });
  }

  // JavaScript is available. The linked stylesheet keys the no-JS
  // presentation (hidden inert controls, the static counter) to the absence
  // of this marker, so it must be written before first paint, not by an
  // island that may never load. theme-init is the one eager script.
  try {
    document.documentElement.dataset.js = '1';
  } catch {
    // Byte-string fallback: the stylesheet treats a missing marker as no-JS.
  }

  try {
    // Synchronous marker proving theme-init ran before first paint.
    document.documentElement.dataset.themeInit = '1';
  } catch {
    // Ignore errors: the marker is diagnostic only.
  }
})();
// @license-end

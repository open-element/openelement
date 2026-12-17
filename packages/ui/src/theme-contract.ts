/**
 * @openelement/ui — the theme contract.
 *
 * The single owner of the document's `data-theme` attribute (P8,
 * `docs/architecture/seams.md` row "html[data-theme] broadcast"). Three
 * consumers; none writes the attribute directly, and none reads or writes the
 * persisted preference outside this module's accessors:
 *
 *   the pre-paint boot script `www/public/theme-init.js` — generated from THIS
 *     module by `tools/repo/generate-theme-init.ts`, because the file is a
 *     classic synchronous script and cannot import a module at runtime; it
 *     passes `globalThis` as its storage host to `readThemePreference` and
 *     seeds `data-theme-mode` from the same normalized preference the runtime
 *     owners read back;
 *   `open-theme-toggle.tsx` — delegates its document write to
 *     `applyDocumentTheme` and its preference reads/writes to
 *     `readThemePreference`/`persistThemePreference`;
 *   `www/app/site-ui/open-site-menu-controller.ts` — the site appearance
 *     controls delegate the same reads/writes, so the storage representation
 *     and the acceptance rule cannot drift between the two runtime owners.
 *
 * "One owner" covers the acceptance rule (`resolveSiteTheme` /
 * `resolveThemePreference`), the preference normalization
 * (`themePreferenceOf`), the storage representation (`THEME_STORAGE_KEY`,
 * `readThemePreference`, `persistThemePreference` — including the
 * blocked/unavailable-storage failure mode) and the document write
 * (`applyDocumentTheme`, the only writer of `html[data-theme]`, and
 * idempotent: re-applying a value already in place is a no-op). It does NOT
 * claim the environment reads are shared: the pre-paint script is a separate
 * runtime, and every consumer still owns acquiring its storage host (the boot
 * script passes `globalThis`; the runtime owners pass their document's
 * `defaultView`) and reading `prefers-color-scheme` at its own boundary before
 * calling the rule. Hydration writes nothing when the resolved theme matches
 * the pre-paint value; an explicit `theme` attribute that overrides it is a
 * deliberate, legal second write. The component's own `data-theme` attribute
 * (host/button presentation) is a different sink, not this seam.
 *
 * Zero imports on purpose: the generator transpiles this file standalone, so
 * every symbol must be self-contained.
 */

/** The two themes the broadcast seam carries. */
export type SiteTheme = 'light' | 'dark';

/**
 * The stored preference alphabet: an explicit theme, or `system` (follow the
 * device preference). A missing/blocked/garbage value normalizes to `system`.
 */
export type ThemePreference = SiteTheme | 'system';

/** The localStorage key both consumers read. */
export const THEME_STORAGE_KEY = 'open-theme';

/**
 * The localStorage-shaped surface the preference accessors touch.
 * Deliberately structural so a browser window, a `doc.defaultView` or a test
 * double can be passed without importing DOM types.
 */
export interface ThemeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * The minimal host surface that may carry the preference storage. A window's
 * `localStorage` getter can itself throw (blocked/party-restricted contexts),
 * so every access goes through the contract's accessors.
 */
export interface ThemeStorageHost {
  readonly localStorage: ThemeStorage;
}

/**
 * The minimal document surface the writer touches. Deliberately structural so
 * the pre-paint script can pass `document.documentElement` and tests can pass
 * a plain object.
 */
export interface ThemeDocument {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  style?: { colorScheme?: string } | null;
}

/** Whether a value is one of the two accepted theme names. */
export function isSiteTheme(value: unknown): value is SiteTheme {
  return value === 'light' || value === 'dark';
}

/**
 * Normalize a raw stored value into the preference alphabet: an exact
 * `light`/`dark` spelling stays explicit, and anything else (missing value,
 * blocked storage, `system`, legacy truthy garbage) follows the system.
 * Callers never re-implement this comparison.
 */
export function themePreferenceOf(saved: string | null | undefined): ThemePreference {
  return isSiteTheme(saved) ? saved : 'system';
}

/**
 * Read the persisted preference through a storage host. A missing key, a
 * blocked/unavailable storage (the host accessor or `getItem` throwing) and a
 * missing host all normalize to `system` — the same fallback the pre-paint
 * script applies to an unreadable storage.
 */
export function readThemePreference(host: ThemeStorageHost | null | undefined): ThemePreference {
  try {
    const storage = host?.localStorage;
    return themePreferenceOf(storage ? storage.getItem(THEME_STORAGE_KEY) : null);
  } catch {
    return 'system';
  }
}

/**
 * Persist a preference through a storage host. Returns whether storage
 * accepted the write; a blocked/unavailable storage is not an error (the
 * in-page theme still changes), so every consumer keeps the same policy.
 */
export function persistThemePreference(
  host: ThemeStorageHost | null | undefined,
  preference: ThemePreference,
): boolean {
  try {
    const storage = host?.localStorage;
    if (!storage) return false;
    storage.setItem(THEME_STORAGE_KEY, preference);
    return true;
  } catch {
    return false;
  }
}

/**
 * Apply one preference to the device preference: an explicit theme wins
 * regardless of the device, `system` follows `prefersLight`, and the
 * documented no-light default is `dark`.
 */
export function resolveThemePreference(
  preference: ThemePreference,
  prefersLight: boolean,
): SiteTheme {
  return preference === 'system' ? (prefersLight ? 'light' : 'dark') : preference;
}

/**
 * The one acceptance rule over a raw saved value: an exact saved
 * `light`/`dark` wins; anything else (missing, blocked storage, legacy truthy
 * garbage) falls back to the system preference; with no light preference the
 * default is `dark` — the toggle's documented no-preference default.
 *
 * Kept as the raw-value spelling the generated pre-paint script consumes;
 * platform consumers should read a `ThemePreference` first.
 */
export function resolveSiteTheme(
  saved: string | null | undefined,
  prefersLight: boolean,
): SiteTheme {
  return resolveThemePreference(themePreferenceOf(saved), prefersLight);
}

/**
 * Apply the theme to the document root — the ONLY writer of
 * `html[data-theme]`.
 *
 * Returns whether anything was written. A theme that is already in place
 * writes nothing (no attribute mutation, no style write), which is what makes
 * the two consumers idempotent together: pre-paint wins the first write and
 * hydration is a no-op instead of a second mutation.
 */
export function applyDocumentTheme(root: ThemeDocument, theme: SiteTheme): boolean {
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

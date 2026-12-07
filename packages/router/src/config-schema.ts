/** Canonical config filename, resolved in the project root. */
export const OPEN_ELEMENT_CONFIG_FILE = 'openelement.config.ts';

/**
 * The exact accepted key set, used by the fail-closed unknown-key check and by
 * the error message (the message must name the accepted surface, never just
 * reject). The nested arrays below are this module's single copy of the
 * sub-key surfaces; the host-tooling loader imports them instead of restating
 * them.
 */
export const OPEN_ELEMENT_CONFIG_KEYS: readonly string[] = [
  'renderer',
  'dirs',
  'layout',
  'packageIslands',
  'head',
  'styles',
  'i18n',
  'viewTransition',
  'tailwind',
  'unocss',
  'speculation',
  'build',
  'middleware',
];

/** Accepted keys inside the `tailwind` options object. */
export const OPEN_ELEMENT_TAILWIND_KEYS: readonly string[] = ['theme'];

/** Accepted keys inside the `unocss` options object. */
export const OPEN_ELEMENT_UNOCSS_KEYS: readonly string[] = ['theme', 'config'];

/** Accepted keys inside `head`. */
export const OPEN_ELEMENT_HEAD_KEYS: readonly string[] = [
  'title',
  'description',
  'lang',
  'favicon',
  'ogImage',
  'stylesheets',
  'scripts',
];

/** Keys of one `head.scripts` entry. */
export const OPEN_ELEMENT_HEAD_SCRIPT_KEYS: readonly string[] = [
  'src',
  'defer',
  'crossOrigin',
  'integrity',
];

/** Head keys that carry a plain string value. */
export const OPEN_ELEMENT_HEAD_STRING_KEYS: readonly string[] = [
  'title',
  'description',
  'lang',
  'favicon',
  'ogImage',
];

/** Accepted keys inside `dirs`. */
export const OPEN_ELEMENT_DIRS_KEYS: readonly string[] = ['routes', 'islands', 'components'];

/** Accepted keys inside `layout`. */
export const OPEN_ELEMENT_LAYOUT_KEYS: readonly string[] = ['import', 'props'];

/** Accepted keys inside `styles`. */
export const OPEN_ELEMENT_STYLES_KEYS: readonly string[] = ['tokens'];

/** Accepted keys inside `i18n`. */
export const OPEN_ELEMENT_I18N_KEYS: readonly string[] = ['locales', 'defaultLocale'];

/** Accepted keys inside `build`. */
export const OPEN_ELEMENT_BUILD_KEYS: readonly string[] = ['manifestBudget'];

/** Accepted keys inside `middleware`. */
export const OPEN_ELEMENT_MIDDLEWARE_KEYS: readonly string[] = ['corsOrigin'];

/**
 * Accepted key sets for `openElement({ ... })` options, used by the
 * fail-closed unknown-key check and by its error message (the message must
 * name the accepted surface, never just reject). The nested arrays below are
 * this module's single copy of the sub-key surfaces; the validator imports
 * them instead of restating them.
 */
export const OPEN_ELEMENT_OPTION_KEYS: readonly string[] = [
  'renderer',
  'dirs',
  'routesDir',
  'islandsDir',
  'componentsDir',
  'layout',
  'layouts',
  'packageIslands',
  'head',
  'styles',
  'i18n',
  'viewTransition',
  'tailwind',
  'speculation',
  'build',
  'middleware',
  'csrf',
  'ssg',
  'adapters',
  'criticalAssets',
  'island',
  'ssr',
  'budgets',
  'ledger',
  'html',
];

/** Accepted keys inside the `tailwind` options object. */
export const OPEN_ELEMENT_TAILWIND_KEYS: readonly string[] = ['theme'];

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
  'injectsIslands',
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
export const OPEN_ELEMENT_LAYOUT_KEYS: readonly string[] = ['import', 'props', 'tagName'];

/** Accepted keys inside `styles`. */
export const OPEN_ELEMENT_STYLES_KEYS: readonly string[] = ['tokens'];

/** Accepted keys inside `i18n`. */
export const OPEN_ELEMENT_I18N_KEYS: readonly string[] = ['locales', 'defaultLocale'];

/** Accepted keys inside `build`. */
export const OPEN_ELEMENT_BUILD_KEYS: readonly string[] = ['outDir', 'manifestBudget'];

/** Accepted keys inside `middleware`. */
export const OPEN_ELEMENT_MIDDLEWARE_KEYS: readonly string[] = [
  'cors',
  'corsOrigin',
  'corsOriginModule',
  'requestId',
  'logger',
  'securityHeaders',
  'csp',
  'use',
];

/** Accepted keys inside `middleware.csp`. */
export const OPEN_ELEMENT_CSP_KEYS: readonly string[] = ['policy', 'nonce', 'reportOnly'];

/** Accepted keys inside `speculation` when it is an object. */
export const OPEN_ELEMENT_SPECULATION_KEYS: readonly string[] = [
  'prerender',
  'prefetch',
  'exclude',
  'eagerness',
];

/** Accepted keys inside `csrf` when it is an object. */
export const OPEN_ELEMENT_CSRF_KEYS: readonly string[] = ['allowedOrigins'];

/** Accepted keys inside `ssg`. */
export const OPEN_ELEMENT_SSG_KEYS: readonly string[] = ['dynamicRouteFailure'];

/** Accepted keys inside the internal `html` transfer shape. */
export const OPEN_ELEMENT_HTML_KEYS: readonly string[] = ['lang', 'title'];

/** Accepted keys inside `island`. */
export const OPEN_ELEMENT_ISLAND_KEYS: readonly string[] = ['upgradeStrategy'];

/** Accepted keys inside `budgets`. */
export const OPEN_ELEMENT_BUDGETS_KEYS: readonly string[] = ['islandKB', 'pageKB', 'totalJsKB'];

/** Accepted keys inside `criticalAssets`. */
export const OPEN_ELEMENT_CRITICAL_ASSETS_KEYS: readonly string[] = [
  'fonts',
  'styles',
  'inlineScripts',
  'allowExternalRenderBlocking',
  'minifyInlineStyles',
  'origin',
];

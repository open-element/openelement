/**
 * @openelement/router configuration in `openelement.config.ts`.
 *
 * The file is optional. The framework applies these defaults where available.
 *
 *   - design tokens: `app/styles/tokens.css` in the document head. Including
 *     this file in `tailwind.theme` or `unocss.theme` skips automatic inlining.
 *   - layout:        `app/layout.tsx` (auto-registered, deletable)
 *   - site title:    the `name` field of `package.json`
 *   - document head: `app/head.tsx` (structural head content, see below)
 *
 * Conflict rule (fail-closed, design principles P6): framework options have
 * exactly ONE home. Passing framework options inline to `openElement()` while a
 * non-empty config file exists is a hard error, never a silent merge.
 *
 * ## `dirs` — where the conventions resolve
 *
 * `dirs` moves the framework's source roots. The tokens.css and layout.tsx
 * conventions FOLLOW the move: they resolve under the SHARED base directory of
 * the three configured roots — their longest common leading path — so
 *
 *   dirs: { routes: 'src/routes', islands: 'src/islands', components: 'src/components' }
 *
 * resolves the conventions as `src/styles/tokens.css` and
 * `src/layout.tsx` (and, for a site that keeps one, `src/data/...`).
 * A partial override that leaves the three roots without a shared leading
 * segment (`dirs: { routes: 'src/pages' }` against the default `app/islands`
 * and `app/components`) moves only the overridden root and leaves the
 * conventions at their defaults — the shared base is then `app`, exactly as
 * when `dirs` is omitted. `dirs` never changes the Vite root: the project root
 * stays the process cwd, and every path stays project-root relative.
 *
 * ## Channels that are NOT part of this surface
 *
 * `inject` (framework options' raw HTML channel) is deliberately absent: raw
 * markup has no home in the config file. Head content is expressed through the
 * structured `head` channel below and through the `app/head.tsx` convention,
 * and the framework option that names an SSR externalization list
 * (`ssr.noExternal`) is derived by the loader from `packageIslands` instead of
 * being configurable — an unknown key is rejected with the accepted-key list.
 *
 * This module is part of the runtime/public surface: it imports no host APIs
 * (no Node, no Vite) so an app config file can import `defineConfig`
 * from `@openelement/router` in any host. File reading and the actual loading
 * live in the host-tooling loader (src/vite/app-config.ts).
 */

export { assertValidUserConfig, frameworkOptionsConflict } from './internal/config-validation.ts';

// `@openelement/element/authoring` is the kernel-free leaf: importing the
// package root barrel here would pull the compiled runtime kernel into the
// config surface (entry-graph-boundary.test.ts).
export { OPEN_ELEMENT_CONFIG_FILE } from './config-schema.ts';

/** Default route directory (`app/routes`), the `dirs.routes` default. */
export const CONVENTION_ROUTES_DIR = 'app/routes';

/** Default island directory (`app/islands`), the `dirs.islands` default. */
export const CONVENTION_ISLANDS_DIR = 'app/islands';

/** Default component directory (`app/components`), the `dirs.components` default. */
export const CONVENTION_COMPONENTS_DIR = 'app/components';

/**
 * Default convention base: the directory the tokens/layout/data conventions
 * resolve under when `dirs` is omitted (or has no shared leading segment).
 */
export const CONVENTION_BASE_DIR = 'app';

/** Convention-relative suffix of the design-token stylesheet. */
export const CONVENTION_STYLES_SUFFIX = 'styles/tokens.css';

/** Convention-relative suffix of the auto-registered layout. */
export const CONVENTION_LAYOUT_SUFFIX = 'layout.tsx';

/** Convention-relative suffix of the structural document-head module. */
export const CONVENTION_HEAD_SUFFIX = 'head.tsx';

/** Convention path for the design-token stylesheet. */
export const CONVENTION_TOKENS_PATH: 'app/styles/tokens.css' = `${CONVENTION_BASE_DIR}/${CONVENTION_STYLES_SUFFIX}`;

/** Convention path for the auto-registered layout. */
export const CONVENTION_LAYOUT_PATH: 'app/layout.tsx' = `${CONVENTION_BASE_DIR}/${CONVENTION_LAYOUT_SUFFIX}`;

/** Convention path for the structural document-head module (`app/head.tsx`). */
export const CONVENTION_HEAD_PATH: 'app/head.tsx' = `${CONVENTION_BASE_DIR}/${CONVENTION_HEAD_SUFFIX}`;

/** The tag name the convention layout is registered under. */
export const CONVENTION_LAYOUT_TAG = 'app-layout';

/** The site-title convention source (the package.json `name` field). */
export const CONVENTION_PACKAGE_JSON = 'package.json';

/** One structured `<script src>` descriptor accepted by `head.scripts`. */
export interface OpenElementHeadScript {
  /** Script URL: absolute, or site-root relative (`/theme-init.js`). */
  src: string;
  /** Emit `defer`; leave unset for a parser-blocking external script. */
  defer?: boolean;
  /** `crossorigin` attribute value, e.g. `anonymous`. */
  crossOrigin?: string;
  /** Subresource-integrity digest for the script. */
  integrity?: string;
}

/**
 * The document-head channel. Structured only: every entry serializes through
 * the framework's URL/attribute validators, so a raw HTML string has no way in.
 * Structural head content that is not expressible here (font preloads, icons,
 * feed links, inline CSS) belongs in the `app/head.tsx` convention instead.
 */
export interface OpenElementHeadConfig {
  /** Document title; defaults to the package.json `name`. */
  title?: string;
  /** `<meta name="description">` + `og:description`. */
  description?: string;
  /** `<html lang>`; defaults to `en`. */
  lang?: string;
  /** Site-root-relative favicon path, emitted as `<link rel="icon">`. */
  favicon?: string;
  /** `og:image` URL. Absolute (crawlable) or site-root-relative. */
  ogImage?: string;
  /** External stylesheets linked into `<head>`. */
  stylesheets?: string[];
  /** External scripts emitted into `<head>`; inline code is not accepted here. */
  scripts?: OpenElementHeadScript[];
}

/** Locale configuration for a locale-prefixed build. */
export interface OpenElementI18nConfig {
  /** Every locale the build emits, default locale included. */
  locales: string[];
  /** The locale served at the unprefixed root. */
  defaultLocale: string;
}

/** Source roots; see the `dirs` section of the module doc comment. */
export interface OpenElementDirsConfig {
  /** Route directory. Defaults to `app/routes`. */
  routes?: string;
  /** Island directory. Defaults to `app/islands`. */
  islands?: string;
  /** Component directory. Defaults to `app/components`. */
  components?: string;
}

/** Build-output switches. */
export interface OpenElementBuildConfig {
  /**
   * Advisory per-entry manifest budgets in KB, e.g.
   * `{ islandKB: 100, totalJsKB: 300 }`.
   */
  manifestBudget?: Record<string, number>;
}

/**
 * Tailwind options. Setting `tailwind: true` uses the default theme and
 * package sources. Explicitly enabling Tailwind also includes Preflight.
 */
export interface TailwindOptions {
  /**
   * Package CSS specifiers or app-relative files to import after package
   * sources. `@tailwindcss/vite` compiles their `@theme` blocks and imports.
   */
  theme?: string[];
}

/**
 * UnoCSS options. Setting `unocss: true` uses the project's UnoCSS config
 * and package sources. Without project presets the framework uses `presetWind4`.
 */
export interface UnocssOptions {
  /**
   * Plain CSS files to include after package sources. Use package specifiers
   * or app-relative paths. Tailwind `@theme` blocks are unsupported.
   */
  theme?: string[];
  /** App-relative config path. Omit it to let UnoCSS discover `uno.config.ts`. */
  config?: string;
}

/** Overrides accepted by an `openelement.config.ts` file (unknown keys fail closed). */
export interface OpenElementUserConfig {
  /** The native renderer is the only supported page renderer and the default. */
  renderer?: 'native';
  /** Source roots; moves the tokens/layout/head conventions with them. */
  dirs?: OpenElementDirsConfig;
  /**
   * Layout. `false` opts out of the `layout.tsx` convention; an
   * object registers the named module. `tagName` is derived from the import's
   * basename, so it is not part of the surface.
   */
  layout?:
    | false
    | {
        import: string;
        props?: Record<string, unknown>;
      };
  /**
   * How component packages are admitted. Omitted or `'auto'` (the default):
   * the scan derives the set from the package element modules the app really
   * imports, and an array adds explicit entries (explicit outranks a derived
   * claim on a shared tag). `'manual'`: the escape hatch — derivation off,
   * only listed packages are admitted, an imported-but-unlisted package is
   * reported with the explicit fix.
   */
  packageIslands?: string[] | 'auto' | 'manual';
  /** Document head channel (structured entries only). */
  head?: OpenElementHeadConfig;
  /** Stylesheet channel. */
  styles?: {
    /** Token stylesheet path; defaults to the `styles/tokens.css` convention. */
    tokens?: string;
  };
  /** Locale-prefixed build configuration. */
  i18n?: OpenElementI18nConfig;
  /**
   * Client-navigation View Transitions. Boolean for now; an object form
   * (per-transition types) is a possible future widening of this key.
   */
  viewTransition?: boolean;
  /**
   * Set `true` or `{ theme }` to enable Tailwind. Leave `unocss` unset or `false`.
   * If both keys are omitted, Tailwind runs only when a component package
   * supplies style sources or requires compilation.
   */
  tailwind?: boolean | TailwindOptions;
  /**
   * Set `true` or `{ config, theme }` to enable UnoCSS. Leave `tailwind` unset
   * or `false`. With neither engine enabled, `false` on either key disables
   * automatic compilation. The build then fails if a package requires it.
   */
  unocss?: boolean | UnocssOptions;
  /**
   * Speculation Rules emission. Boolean for now: `true` uses the framework
   * route-derived defaults, `false` emits none. An object form (explicit
   * prerender/prefetch lists, exclusions, eagerness) is a possible future
   * widening of this key.
   */
  speculation?: boolean;
  /** Build-output switches. */
  build?: OpenElementBuildConfig;
  /** Built-in middleware channel. */
  middleware?: {
    /** CORS allowlist; omitted means localhost-only reflection (production warning). */
    corsOrigin?: string | string[];
  };
}

/** `defineConfig()` — identity helper that pins the config file's shape. */
export function defineConfig(config: OpenElementUserConfig): OpenElementUserConfig {
  return config;
}

export {
  OPEN_ELEMENT_BUILD_KEYS,
  OPEN_ELEMENT_CONFIG_KEYS,
  OPEN_ELEMENT_DIRS_KEYS,
  OPEN_ELEMENT_HEAD_KEYS,
  OPEN_ELEMENT_HEAD_SCRIPT_KEYS,
  OPEN_ELEMENT_HEAD_STRING_KEYS,
  OPEN_ELEMENT_I18N_KEYS,
  OPEN_ELEMENT_LAYOUT_KEYS,
  OPEN_ELEMENT_MIDDLEWARE_KEYS,
  OPEN_ELEMENT_STYLES_KEYS,
  OPEN_ELEMENT_TAILWIND_KEYS,
  OPEN_ELEMENT_UNOCSS_KEYS,
} from './config-schema.ts';

/** True when a config-file export carries at least one override. */
export function hasUserConfigEntries(config: OpenElementUserConfig): boolean {
  return Object.keys(config).length > 0;
}

/**
 * True when an inline `openElement()` argument carries at least one framework
 * option (`undefined` values do not count: a caller may forward a sparse
 * options object). Used for the one-home conflict rule.
 */
export function hasInlineFrameworkOptions(options: Record<string, unknown> | undefined): boolean {
  if (!options) return false;
  return Object.values(options).some((value) => value !== undefined);
}

/** Derive the layout tag name from its module basename (`open-layout.tsx` -> `open-layout`). */
export function tagNameFromModule(importPath: string): string {
  const base = importPath.split('/').pop() ?? importPath;
  const withoutExtension = base.replace(/\.(tsx|ts|jsx|js)$/u, '');
  return withoutExtension
    .replace(/([a-z0-9])([A-Z])/gu, '$1-$2')
    .replace(/[^a-zA-Z0-9-]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .toLowerCase();
}

/**
 * Resolve `dirs` to the three absolute-in-project roots the scanner reads.
 * Omitted entries take the documented defaults.
 */
export function resolveDirs(dirs: OpenElementDirsConfig | undefined): {
  routes: string;
  islands: string;
  components: string;
  /** The shared leading directory the file conventions resolve under. */
  base: string;
} {
  const routes = stripTrailingSlash(dirs?.routes ?? CONVENTION_ROUTES_DIR);
  const islands = stripTrailingSlash(dirs?.islands ?? CONVENTION_ISLANDS_DIR);
  const components = stripTrailingSlash(dirs?.components ?? CONVENTION_COMPONENTS_DIR);
  return { routes, islands, components, base: conventionBaseDir([routes, islands, components]) };
}

function stripTrailingSlash(path: string): string {
  return path.replace(/\/+$/u, '');
}

/**
 * The shared leading path of every configured root. Falls back to
 * {@linkcode CONVENTION_BASE_DIR} (`app`) when the roots share no leading
 * segment: the conventions then keep their defaults while the overridden
 * roots move, which is the documented partial-override behavior.
 */
function conventionBaseDir(roots: readonly string[]): string {
  const segments = roots.map((root) => root.split('/').filter(Boolean));
  const first = segments[0] ?? [];
  const shared: string[] = [];
  for (let index = 0; index < first.length; index++) {
    const segment = first[index];
    if (segments.every((parts) => parts[index] === segment)) shared.push(segment);
    else break;
  }
  return shared.length > 0 ? shared.join('/') : CONVENTION_BASE_DIR;
}

/** The token stylesheet convention path for a resolved `dirs` block. */
export function conventionTokensPath(base: string): string {
  return `${base}/${CONVENTION_STYLES_SUFFIX}`;
}

/** The layout convention path for a resolved `dirs` block. */
export function conventionLayoutPath(base: string): string {
  return `${base}/${CONVENTION_LAYOUT_SUFFIX}`;
}

/** The structural document-head convention path for a resolved `dirs` block. */
export function conventionHeadPath(base: string): string {
  return `${base}/${CONVENTION_HEAD_SUFFIX}`;
}

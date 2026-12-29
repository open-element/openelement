/**
 * @openelement/router configuration surface for `openElement({ ... })` in
 * `vite.config.ts`.
 *
 * Framework options have exactly ONE home: the `openElement()` call in the
 * project's `vite.config.ts`. The framework still applies these file
 * conventions where an option is omitted:
 *
 *   - design tokens: `app/styles/tokens.css` in the document head. Including
 *     this file in `tailwind.theme` skips automatic inlining.
 *   - layout:        `app/layout.tsx` (auto-registered, deletable)
 *   - site title:    the `name` field of `package.json`
 *   - document head: `app/head.tsx` (structural head content, see below)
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
 * segment (`dirs: { routes: 'src/pages' }` against the default `app/components`
 * roots) moves only the overridden root and leaves the
 * conventions at their defaults — the shared base is then `app`, exactly as
 * when `dirs` is omitted. `dirs` never changes the Vite root: the project root
 * stays the process cwd, and every path stays project-root relative.
 * The explicit `routesDir` / `islandsDir` / `componentsDir` options are the
 * flat spellings of the same roots.
 *
 * ## Channels that are NOT part of this surface
 *
 * Raw markup has no home in framework options. Head content is expressed
 * through the structured `head` channel below and through the `app/head.tsx`
 * convention, and an unknown key is rejected with the accepted-key list.
 *
 * This module is part of the runtime/public surface: it imports no host APIs
 * (no Node, no Vite). Option resolution and the file conventions live in the
 * host-tooling resolver (src/vite/app-config.ts).
 */

import { trimCharacterEdges } from './internal/text-trim.ts';

/** Default route directory (`app/routes`), the `dirs.routes` default. */
export const CONVENTION_ROUTES_DIR = 'app/routes';

/** Default island/component directory (`app/components`), the `dirs.islands` default. */
export const CONVENTION_ISLANDS_DIR = 'app/components';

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
  /**
   * Whether this script may add island hosts (or custom elements) at runtime.
   * Defaults to `true`: an arbitrary head script keeps the client bootstrap
   * available even on a page whose rendered markup has no islands. Set `false`
   * only for static chrome scripts (theme preference, enhancement helpers)
   * that never create or upgrade custom elements; such a script still emits
   * unchanged, but zero-island pages stay zero-JS and the client build keeps
   * the smaller document catalogue.
   */
  injectsIslands?: boolean;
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
  /** Island directory. Defaults to `app/components`. */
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

/** Token stylesheet override; defaults to the `styles/tokens.css` convention. */
export interface OpenElementStylesConfig {
  /** Token stylesheet path; defaults to the `styles/tokens.css` convention. */
  tokens?: string;
}

/**
 * Layout option accepted by `openElement()`. `false` opts out of the
 * `layout.tsx` convention; `'default'` uses the built-in layout; an object
 * registers the named module. `tagName` is derived from the import's basename
 * when omitted.
 */
export type OpenElementLayoutOption =
  | false
  | 'default'
  | {
      import: string;
      props?: Record<string, unknown>;
      tagName?: string;
    };

export {
  OPEN_ELEMENT_BUILD_KEYS,
  OPEN_ELEMENT_CSP_KEYS,
  OPEN_ELEMENT_CSRF_KEYS,
  OPEN_ELEMENT_DIRS_KEYS,
  OPEN_ELEMENT_HEAD_KEYS,
  OPEN_ELEMENT_HEAD_SCRIPT_KEYS,
  OPEN_ELEMENT_HEAD_STRING_KEYS,
  OPEN_ELEMENT_HTML_KEYS,
  OPEN_ELEMENT_I18N_KEYS,
  OPEN_ELEMENT_LAYOUT_KEYS,
  OPEN_ELEMENT_MIDDLEWARE_KEYS,
  OPEN_ELEMENT_OPTION_KEYS,
  OPEN_ELEMENT_SPECULATION_KEYS,
  OPEN_ELEMENT_SSG_KEYS,
  OPEN_ELEMENT_STYLES_KEYS,
  OPEN_ELEMENT_TAILWIND_KEYS,
} from './config-schema.ts';

/** Derive the layout tag name from its module basename (`open-layout.tsx` -> `open-layout`). */
export function tagNameFromModule(importPath: string): string {
  const base = importPath.split('/').pop() ?? importPath;
  const withoutExtension = base.replace(/\.(tsx|ts|jsx|js)$/u, '');
  return trimCharacterEdges(
    withoutExtension.replace(/([a-z0-9])([A-Z])/gu, '$1-$2').replace(/[^a-zA-Z0-9-]+/gu, '-'),
    '-',
  ).toLowerCase();
}

/** Explicit flat source-root spellings accepted beside the `dirs` block. */
export interface ResolveSourceRootOverrides {
  routesDir?: string;
  islandsDir?: string;
  componentsDir?: string;
}

/**
 * Resolve `dirs` (plus any flat root overrides) to the three project-relative
 * roots the scanner reads. Omitted entries take the documented defaults.
 */
export function resolveDirs(
  dirs: OpenElementDirsConfig | undefined,
  overrides: ResolveSourceRootOverrides = {},
): {
  routes: string;
  islands: string;
  components: string;
  /** The shared leading directory the file conventions resolve under. */
  base: string;
} {
  const routes = stripTrailingSlash(overrides.routesDir ?? dirs?.routes ?? CONVENTION_ROUTES_DIR);
  const islands = stripTrailingSlash(
    overrides.islandsDir ?? dirs?.islands ?? CONVENTION_ISLANDS_DIR,
  );
  const components = stripTrailingSlash(
    overrides.componentsDir ??
      dirs?.components ??
      (overrides.islandsDir !== undefined ? overrides.islandsDir : CONVENTION_COMPONENTS_DIR),
  );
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

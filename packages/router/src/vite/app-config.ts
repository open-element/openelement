/**
 * @openelement/router — application option and convention resolution.
 *
 * `openElement({ ... })` in `vite.config.ts` is the ONE home for framework
 * options. The Vite plugin's `config` hook resolves those options against the
 * project root and applies the file conventions (`styles/tokens.css`,
 * `layout.tsx`, `head.tsx`, and the package.json `name` title) wherever an
 * option is omitted. There is no separate framework options file.
 */

import type { FrameworkOptions } from './framework.ts';
import type { SsgBehaviorOptions } from '@openelement/protocol/ssg';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'pathe';
import { buildError } from '../internal/error-codes.ts';
import { trimTrailingWhitespace } from '../internal/text-trim.ts';
import {
  conventionHeadPath,
  conventionLayoutPath,
  conventionTokensPath,
  CONVENTION_LAYOUT_TAG,
  CONVENTION_PACKAGE_JSON,
  resolveDirs,
  tagNameFromModule,
  type OpenElementDirsConfig,
  type OpenElementHeadConfig,
  type OpenElementLayoutOption,
  type OpenElementStylesConfig,
} from '../config.ts';
import { HEAD_INJECT_FIELDS, headFragmentsFor } from './app-config-head.ts';
import { assertValidOpenElementOptions } from '../internal/config-validation.ts';

export {
  filterHeadExtrasForRoute,
  headFragmentsForRoute,
  routeDeclaredOgProperties,
} from './app-config-head.ts';

/** Options accepted by the application option resolver and low-level plugin. */
export interface AppConfigOptions extends Omit<FrameworkOptions, 'html' | 'layout'> {
  /** Document head channel: document title/lang plus structured head entries. */
  head?: OpenElementHeadConfig;
  /** Source roots; moves the tokens/layout/head conventions with them. */
  dirs?: OpenElementDirsConfig;
  /** Component root override; participates in the shared convention base. */
  componentsDir?: string;
  /** Token stylesheet override. */
  styles?: OpenElementStylesConfig;
  /** Layout declaration; a missing `tagName` is derived from the import basename. */
  layout?: OpenElementLayoutOption;
  /** Low-level internal HTML channel (`openElement()` exposes `head`). */
  html?: FrameworkOptions['html'];
}

/** A file convention that supplied options for this resolution. */
export interface ConventionUse {
  /** Project-relative convention path. */
  path: string;
  /** What the convention provided. */
  provides: 'tokens' | 'layout' | 'title' | 'head';
}

/** Resolution result handed back to the consumers. */
export interface ResolvedAppConfig {
  /** Framework options after inline options and file conventions. */
  options: FrameworkOptions & { ssg?: SsgBehaviorOptions };
  headAssets: import('./head-injection.ts').HeadAssets;
  /** Conventions that contributed (empty when every option was explicit). */
  conventions: ConventionUse[];
  /**
   * Project-relative path of the `app/head.tsx` convention, or null when the
   * app has none. The module itself is compiled by the build (head-convention.ts)
   * — this loader only states WHICH file the convention resolved to.
   */
  headConventionFile: string | null;
}

export interface ResolveAppConfigInput {
  /** Absolute project root. */
  root: string;
  /** Framework options passed to `openElement({ ... })`. */
  options?: unknown;
}

/**
 * Retired inline option spellings, each mapped to the guidance that names its
 * replacement.
 *
 * Only the public framework-options face is checked here: `FrameworkOptions.html`
 * and `FrameworkOptions.layout` are the internal transfer shapes the resolved
 * options carry, and the low-level `createOpenPlugin()` (not public API) keeps
 * reading them.
 */
const RENAMED_INLINE_KEYS: Readonly<Record<string, string>> = {
  html:
    `the document-head channel is spelled "head": ` +
    `Move the value to openElement({ head: { title, description, lang, favicon, ogImage, stylesheets, scripts } }).`,
  appShell:
    `the layout is spelled "layout": ` +
    `openElement({ layout: { import, props } }). If you use app/layout.tsx, omit the layout option.`,
};

export function assertNoRenamedInlineKeys(options: Record<string, unknown> | undefined): void {
  if (!options) return;
  const renamed = Object.keys(RENAMED_INLINE_KEYS).find((key) => options[key] !== undefined);
  if (renamed === undefined) return;
  throw buildError(
    'CONFIG_RENAMED_KEY',
    `[openElement] openElement({ ${renamed}: … }) was renamed: ${RENAMED_INLINE_KEYS[renamed]}`,
  );
}

/**
 * One token-stylesheet fragment; the file's own trailing newline is kept once.
 * No marker attribute: the head-safety validator only admits media/nonce/title
 * on <style> and rejects anything else, which is the correct fail-closed
 * default to stay inside.
 */
function tokensFragmentFor(css: string): string {
  return `<style>\n${trimTrailingWhitespace(css)}\n</style>`;
}

function readTextFileIfPresent(path: string): string | null {
  if (!existsSync(path)) return null;
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    throw buildError(
      'CONFIG_INVALID',
      `[openElement] Could not read ${path}: ${error instanceof Error ? error.message : error}`,
    );
  }
}

function packageName(root: string): string | null {
  const raw = readTextFileIfPresent(join(root, CONVENTION_PACKAGE_JSON));
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as { name?: unknown };
    return typeof parsed.name === 'string' && parsed.name.length > 0 ? parsed.name : null;
  } catch {
    // A malformed package.json is owned by the package manager, not by the
    // title convention: fall back to the next source instead of failing here.
    return null;
  }
}

/**
 * Resolve framework options from the `openElement()` argument and the file
 * conventions. Throws fail-closed on an unknown/invalid option key and on an
 * explicitly configured token stylesheet that does not exist.
 */
export function resolveAppConfig(input: ResolveAppConfigInput): ResolvedAppConfig {
  const raw = input.options === undefined ? {} : input.options;
  assertValidOpenElementOptions(raw);
  const options = raw as AppConfigOptions;
  const { root } = input;
  const conventions: ConventionUse[] = [];

  // --- source roots: `dirs` and the flat root options move the framework's
  // lookups, and the file conventions follow the shared base of the three roots.
  const dirs = resolveDirs(options.dirs, {
    routesDir: options.routesDir,
    islandsDir: options.islandsDir,
    componentsDir: options.componentsDir,
  });

  // --- layout: explicit option > convention ---
  let layout: FrameworkOptions['layout'];
  const explicitLayout = options.layout;
  if (explicitLayout === false) {
    layout = false;
  } else if (explicitLayout === 'default') {
    layout = 'default';
  } else if (explicitLayout !== undefined) {
    layout = {
      tagName: explicitLayout.tagName ?? tagNameFromModule(explicitLayout.import),
      import: explicitLayout.import,
      props: explicitLayout.props ?? {},
    };
  } else {
    const conventionPath = conventionLayoutPath(dirs.base);
    if (existsSync(join(root, conventionPath))) {
      layout = {
        tagName: CONVENTION_LAYOUT_TAG,
        import: `./${conventionPath}`,
        props: {},
      };
      conventions.push({ path: conventionPath, provides: 'layout' });
    }
  }

  const headBlock = options.head;
  // Two channels read the title with different omission semantics: the
  // document <title> falls back to the package.json name, but the site-level
  // og:* block honors EXPLICIT configuration only — a head block that omits
  // `title` suppresses the og:title/og:site_name pair, which the page-level
  // head owns (the Document seam emits it ahead of these fragments).
  const explicitHeadTitle = headBlock?.title ?? null;
  const explicitTitle = explicitHeadTitle ?? options.html?.title ?? null;
  let title = explicitTitle;
  if (title === null) {
    const name = packageName(root);
    if (name !== null) {
      title = name;
      conventions.push({ path: CONVENTION_PACKAGE_JSON, provides: 'title' });
    }
  }

  // --- token stylesheet: explicit option > convention ---
  const tokenSource = options.styles?.tokens ?? conventionTokensPath(dirs.base);
  /**
   * One owner per token file. A file the application's own style entry
   * declares (`tailwind.theme`) is compiled into the document sheet by the
   * engine, so the INLINE token convention must not carry it too: the two
   * channels would deliver one file twice, and an engine source talks the
   * engine's own language (`@theme` blocks, bare `@import`s) which the inline
   * `<style>` channel rejects as unsafe CSS by design. The declared source
   * wins — the application asked the engine for it.
   */
  const engineThemeSources =
    typeof options.tailwind === 'object' ? (options.tailwind.theme ?? []) : [];
  const declaredByEngine = (source: string): boolean =>
    source === tokenSource || join(root, source) === join(root, tokenSource);
  let tokensFragment: string | undefined;
  if (options.styles?.tokens !== undefined) {
    const css = readTextFileIfPresent(join(root, tokenSource));
    if (css === null) {
      throw buildError(
        'CONFIG_INVALID',
        `[openElement] openElement({ styles: { tokens: "${tokenSource}" } }) points at a file ` +
          `that does not exist in ${root}. Create it or remove the override.`,
      );
    }
    tokensFragment = tokensFragmentFor(css);
  } else if (!engineThemeSources.some(declaredByEngine)) {
    const css = readTextFileIfPresent(join(root, tokenSource));
    if (css !== null) {
      tokensFragment = tokensFragmentFor(css);
      conventions.push({ path: tokenSource, provides: 'tokens' });
    }
  }

  const headFragments = [
    ...(tokensFragment === undefined ? [] : [tokensFragment]),
    ...headFragmentsFor({ head: headBlock, title: explicitHeadTitle }),
  ];

  const resolvedRecord: Record<string, unknown> = { ...options };
  delete resolvedRecord['head'];
  delete resolvedRecord['dirs'];
  delete resolvedRecord['styles'];
  delete resolvedRecord['componentsDir'];
  const resolved = resolvedRecord as unknown as FrameworkOptions & { ssg?: SsgBehaviorOptions };

  resolved.routesDir = dirs.routes;
  resolved.islandsDir = dirs.islands;
  if (layout === undefined) delete resolved.layout;
  else resolved.layout = layout;

  // `packageIslands` additionally becomes the SSR externalization list: a
  // package whose island modules the build admits must be BUNDLED, not
  // imported at run time. The EXPLICIT entries derive it here; scan-time-derived
  // packages are appended by the scan (plugin-scanners) once the derivation
  // knows them.
  const headScripts = HEAD_INJECT_FIELDS.scripts(headBlock?.scripts);
  const headStylesheets = HEAD_INJECT_FIELDS.stylesheets(headBlock?.stylesheets);
  const packageIslands = options.packageIslands;
  // Only an array carries explicit packages; 'auto' and 'manual' name the
  // derivation mode and contribute none (spreading the string would smear its
  // characters into the list).
  const explicitPackageIslands = Array.isArray(packageIslands) ? packageIslands : [];
  if (packageIslands !== undefined) {
    resolved.packageIslands = Array.isArray(packageIslands) ? [...packageIslands] : packageIslands;
  }
  if (explicitPackageIslands.length > 0) {
    // The derivation ADDS: a caller that stated its own `ssr.noExternal` keeps
    // every entry, with the declared packages appended (deduplicated).
    const inlineNoExternal = options.ssr?.noExternal;
    resolved.ssr = {
      ...options.ssr,
      noExternal: [...new Set([...(inlineNoExternal ?? []), ...explicitPackageIslands])],
    };
  }

  const lang = headBlock?.lang ?? options.html?.lang;
  if (title !== null || lang !== undefined) {
    resolved.html = {
      ...(options.html ?? {}),
      ...(title === null ? {} : { title }),
      ...(lang === undefined ? {} : { lang }),
    };
  }

  const headConventionPath = conventionHeadPath(dirs.base);
  const headConventionFile = existsSync(join(root, headConventionPath)) ? headConventionPath : null;
  if (headConventionFile !== null) {
    conventions.push({ path: headConventionFile, provides: 'head' });
  }

  return {
    options: resolved,
    headAssets: { headFragments, scripts: headScripts, stylesheets: headStylesheets },
    // Resolution order is an implementation detail; the reported list is
    // sorted so logs/tests are deterministic.
    conventions: conventions.toSorted((a, b) => a.path.localeCompare(b.path)),
    headConventionFile,
  };
}

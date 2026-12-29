/**
 * @openelement/router - `openelement.config.ts` loader (host tooling, #1411).
 *
 * One resolution path, three consumers:
 *   - the Vite plugin (src/vite/plugin.ts) — loads the file through
 *     {@linkcode loadAppConfigFromFile} (Vite's own TS config loader with a
 *     bundle-loader retry for non-erasable syntax), so dev, `cli/build` and
 *     the SSG phases all read the same options object;
 *   - `cli/build` — reaches the same code through the plugin it configures;
 *   - `cli/start` — loads the file through the same
 *     {@linkcode loadAppConfigFromFile} helper, preferring the host runtime's
 *     native import on modern Node and JavaScript configs and falling back to
 *     Vite's standard bundle loader when the host cannot execute the config
 *     (Node 22.12 has no default TypeScript stripping; Node 24's strip-only
 *     loader rejects non-erasable syntax such as enums). Vite is a Router
 *     runtime dependency, so this fallback is available in production-only
 *     installs too.
 *
 * The module's top level deliberately imports no Vite: both entry paths go
 * through {@linkcode loadAppConfigFromFile}, which dynamically imports Vite
 * only when its loader path runs. File conventions (`app/styles/tokens.css`,
 * `app/layout.tsx`, the package.json `name`) are resolved here so every
 * consumer agrees on what "configured" means.
 */

import type { FrameworkOptions } from './framework.ts';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'pathe';
import { pathToFileURL } from 'node:url';
import { buildError } from '../internal/error-codes.ts';
import { trimTrailingWhitespace } from '../internal/text-trim.ts';
import { conventionLayoutPath, CONVENTION_LAYOUT_PATH } from '../config.ts';
import { conventionHeadPath } from '../config.ts';
import { conventionTokensPath } from '../config.ts';
import { resolveDirs } from '../config.ts';
import { defaultViteConfigLoader, type ViteConfigLoader } from '../internal/vite-config-loader.ts';
import { HEAD_INJECT_FIELDS, headFragmentsFor } from './app-config-head.ts';
import { assertValidUserConfig, frameworkOptionsConflict } from '../internal/config-validation.ts';
import {
  CONVENTION_LAYOUT_TAG,
  CONVENTION_PACKAGE_JSON,
  hasInlineFrameworkOptions,
  hasUserConfigEntries,
  OPEN_ELEMENT_CONFIG_FILE,
  type OpenElementUserConfig,
  tagNameFromModule,
} from '../config.ts';

export {
  filterHeadExtrasForRoute,
  headFragmentsForRoute,
  routeDeclaredOgProperties,
} from './app-config-head.ts';

/** A file convention that supplied options for this resolution. */
export interface ConventionUse {
  /** Project-relative convention path. */
  path: string;
  /** What the convention provided. */
  provides: 'tokens' | 'layout' | 'title' | 'head';
}

/** Resolution result handed back to the consumers. */
export interface ResolvedAppConfig {
  /** Framework options after the config file and the file conventions. */
  options: FrameworkOptions;
  headAssets: import('./head-injection.ts').HeadAssets;
  /** Absolute config-file path, or null when the app has no config file. */
  configFile: string | null;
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
  /** Absolute config-file path, or null when absent. */
  configFile: string | null;
  /** The config-file default export (already imported by the caller). */
  importedConfig?: unknown;
  /** Framework options the caller passed inline (already default-filled). */
  inlineOptions?: Record<string, unknown>;
  /**
   * Whether the caller supplied any framework option inline. Stated by the
   * caller because default-filled options are not user input.
   */
  inlineOptionsPresent?: boolean;
}

/**
 * Inline `openElement({ ... })` keys this face no longer carries, each mapped
 * to the guidance that names its replacement.
 *
 * The inline face spells each channel the way `openelement.config.ts` does.
 * An old spelling had two names for one channel; accepting both would let a
 * build read a key the config file rejects, so passing one fails closed
 * instead of being silently ignored.
 *
 * Only the framework-options face is checked here: `FrameworkOptions.html`
 * and `FrameworkOptions.layout` are the internal transfer shapes the resolved
 * options carry, and the low-level `createOpenPlugin()` (not public API)
 * keeps reading them.
 */
const RENAMED_INLINE_KEYS: Readonly<Record<string, string>> = {
  html:
    `the document-head channel is spelled "head" both inline and in ${OPEN_ELEMENT_CONFIG_FILE}. ` +
    `Move the value to openElement({ head: { title, description, lang, favicon, ogImage, stylesheets, scripts } }) ` +
    `— or, for framework options in a project with a config file, into ` +
    `${OPEN_ELEMENT_CONFIG_FILE} itself and call openElement() with no arguments.`,
  appShell:
    `the layout is spelled "layout" both inline and in ${OPEN_ELEMENT_CONFIG_FILE}: ` +
    `openElement({ layout: { import, props } }). If you use ${CONVENTION_LAYOUT_PATH}, omit the layout option.`,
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

/** Absolute path of the app config file when the project has one. */
export function detectAppConfigFile(root: string): string | null {
  const candidate = join(root, OPEN_ELEMENT_CONFIG_FILE);
  return existsSync(candidate) ? candidate : null;
}

const TS_CONFIG_EXTENSION = /\.(?:[cm]?ts|tsx)$/i;

function missingDefaultConfigError(): Error {
  return buildError(
    'CONFIG_INVALID',
    `[openElement] ${OPEN_ELEMENT_CONFIG_FILE} must default-export a config object: ` +
      `export default { ... } satisfies OpenElementUserConfig.`,
  );
}

async function importConfigThroughHost(
  filePath: string,
): Promise<{ found: boolean; value?: unknown }> {
  const module = (await import(`${pathToFileURL(filePath).href}?t=${Date.now()}`)) as {
    default?: unknown;
  };
  if (module.default === undefined) return { found: false };
  return { found: true, value: module.default };
}

export interface LoadAppConfigFileOptions {
  /** Vite mode passed to the config loader (defaults to `production`). */
  mode?: string;
  /** Vite command passed to the config loader (defaults to `serve`). */
  command?: 'build' | 'serve';
  /**
   * Try the host runtime's native import before Vite's loader. `cli/start`
   * uses this so Node 24 and JavaScript configs work without touching Vite;
   * the Vite plugin keeps Vite's loader so dev invalidation stays intact.
   */
  preferHostImport?: boolean;
}

function configEnvFor(options: LoadAppConfigFileOptions): {
  mode: string;
  command: 'build' | 'serve';
  isSsrBuild: boolean;
  isPreview: boolean;
} {
  return {
    mode: options.mode ?? 'production',
    command: options.command ?? 'serve',
    isSsrBuild: false,
    isPreview: false,
  };
}

async function loadThroughVite(
  filePath: string,
  options: LoadAppConfigFileOptions,
  loader: ViteConfigLoader,
): Promise<unknown> {
  const { loadConfigFromFile } = await import('vite');
  const loaded = await loadConfigFromFile(
    configEnvFor(options),
    filePath,
    dirname(filePath),
    'silent',
    undefined,
    loader,
  );
  if (loaded?.config === undefined) throw missingDefaultConfigError();
  return loaded.config;
}

/**
 * Load a config through Vite's config loader, retrying with Vite's `bundle`
 * loader when the runtime-selected `native` loader rejects non-erasable
 * TypeScript syntax (for example `enum`). Node 22.12 already selects `bundle`
 * and fails once; Node 24's strip-only loader fails on non-erasable syntax and
 * then takes the retry.
 */
async function loadThroughViteWithFallback(
  filePath: string,
  options: LoadAppConfigFileOptions,
): Promise<unknown> {
  const loader = defaultViteConfigLoader();
  try {
    return await loadThroughVite(filePath, options, loader);
  } catch (error) {
    if (loader === 'bundle') throw error;
    return await loadThroughVite(filePath, options, 'bundle');
  }
}

async function loadThroughHostWithFallback(
  filePath: string,
  options: LoadAppConfigFileOptions,
): Promise<unknown> {
  if (!TS_CONFIG_EXTENSION.test(filePath)) {
    const loaded = await importConfigThroughHost(filePath);
    if (!loaded.found) throw missingDefaultConfigError();
    return loaded.value;
  }
  let missingDefault = false;
  try {
    const loaded = await importConfigThroughHost(filePath);
    if (loaded.found) return loaded.value;
    missingDefault = true;
  } catch {
    // Node 22.12 throws ERR_UNKNOWN_FILE_EXTENSION for a `.ts` config; Node
    // 24's strip-only loader rejects non-erasable syntax. Vite's bundle loader
    // handles both on every supported Node version.
  }
  if (missingDefault) throw missingDefaultConfigError();
  return loadThroughViteWithFallback(filePath, options);
}

/**
 * The ONE loader for `openelement.config.ts` across the Vite plugin and the
 * runtime CLI. The plugin uses Vite's loader first (the runtime-selected
 * native loader, then the bundle loader on non-erasable syntax); `cli/start`
 * opts into the host import first and uses the same Vite bundle fallback when
 * the host cannot execute the file.
 */
export function loadAppConfigFromFile(
  filePath: string,
  options: LoadAppConfigFileOptions = {},
): Promise<unknown> {
  if (options.preferHostImport) return loadThroughHostWithFallback(filePath, options);
  return loadThroughViteWithFallback(filePath, options);
}

/**
 * Import the config file through the host runtime when Node can execute
 * TypeScript directly. Node 22.12 (before default TypeScript stripping) cannot
 * import a `.ts` config natively, so that case lazily uses Vite's standard
 * bundle loader; Vite is already a Router dependency. Node 24 and JavaScript
 * configs keep the direct import, and the cache-busting query makes a dev
 * edit observable (the plugin path uses Vite's loader instead, which does its
 * own invalidation).
 */
export function importAppConfigModule(filePath: string): Promise<unknown> {
  return loadAppConfigFromFile(filePath, { preferHostImport: true });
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
 * Resolve framework options from the config file, the file conventions, and the
 * caller's inline options. Throws fail-closed on the one-home conflict, on an
 * unknown/invalid config key, and on an explicitly configured token stylesheet
 * that does not exist.
 */
export function resolveAppConfig(input: ResolveAppConfigInput): ResolvedAppConfig {
  const { root, configFile } = input;
  const inline = input.inlineOptions ?? {};
  const inlinePresent = input.inlineOptionsPresent ?? hasInlineFrameworkOptions(inline);
  const conventions: ConventionUse[] = [];

  let fileConfig: OpenElementUserConfig | undefined;
  if (configFile !== null) {
    assertValidUserConfig(input.importedConfig);
    fileConfig = input.importedConfig;
    if (hasUserConfigEntries(fileConfig) && inlinePresent) {
      throw frameworkOptionsConflict();
    }
  }
  const overrides: OpenElementUserConfig =
    fileConfig && hasUserConfigEntries(fileConfig) ? fileConfig : {};

  // --- source roots: `dirs` moves the framework's lookups, and the file
  // conventions follow the shared base of the three roots (config.ts).
  const dirs = resolveDirs(overrides.dirs);

  // The head channel has ONE spelling on every face (`head`); the loader reads
  // the config-file block and the inline block through the same translation.
  const inlineHead = inline['head'] as OpenElementUserConfig['head'] | undefined;
  if (inlineHead !== undefined) assertValidUserConfig({ head: inlineHead });
  const headBlock: OpenElementUserConfig['head'] | undefined = overrides.head ?? inlineHead;

  const inlineLayout = inline['layout'] as FrameworkOptions['layout'];

  // --- layout: override > inline > convention ---
  let layout: FrameworkOptions['layout'];
  if (overrides.layout === false) {
    layout = false;
  } else if (overrides.layout) {
    layout = {
      tagName: tagNameFromModule(overrides.layout.import),
      import: overrides.layout.import,
      props: overrides.layout.props ?? {},
    };
  } else if (inlineLayout !== undefined) {
    layout = inlineLayout;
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

  // --- title: override > inline head.title > package.json name ---
  // Two channels read the title with different omissions semantics: the
  // document <title> falls back to the package.json name, but the site-level
  // og:* block honors EXPLICIT configuration only — a head block that omits
  // `title` suppresses the og:title/og:site_name pair, which the page-level
  // head owns (the Document seam emits it ahead of these fragments).
  const explicitTitle = headBlock?.title ?? null;
  let title = explicitTitle;
  if (title === null) {
    const name = packageName(root);
    if (name !== null) {
      title = name;
      conventions.push({ path: CONVENTION_PACKAGE_JSON, provides: 'title' });
    }
  }

  // --- token stylesheet: override > convention ---
  const tokenSource = overrides.styles?.tokens ?? conventionTokensPath(dirs.base);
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
    typeof overrides.tailwind === 'object' ? (overrides.tailwind.theme ?? []) : [];
  const declaredByEngine = (source: string): boolean =>
    source === tokenSource || join(root, source) === join(root, tokenSource);
  let tokensFragment: string | undefined;
  if (overrides.styles?.tokens !== undefined) {
    const css = readTextFileIfPresent(join(root, tokenSource));
    if (css === null) {
      throw buildError(
        'CONFIG_INVALID',
        `[openElement] ${OPEN_ELEMENT_CONFIG_FILE} styles.tokens points at "${tokenSource}", ` +
          `but that file does not exist in ${root}. Create it or remove the override.`,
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
    ...headFragmentsFor({ head: headBlock, title: explicitTitle }),
  ];

  // Only defined keys are returned: the caller applies this on top of its own
  // resolved options (directory defaults are owned by the caller).
  const options: FrameworkOptions = {};
  if (overrides.renderer !== undefined) {
    // The loader rejects a retired 'lit' value with an explicit migration
    // error (config.ts); re-assert here so a caller that bypasses the loader
    // cannot silently fall through to the native renderer.
    assertValidUserConfig({ renderer: overrides.renderer });
    options.renderer = 'native';
  }
  // The roots are emitted only when `dirs` was configured: without it the
  // caller's own defaults already are these values, and restating them here
  // would make `resolveAppConfig` look like it owns the directory defaults.
  if (overrides.dirs !== undefined) {
    options.routesDir = dirs.routes;
    options.islandsDir = dirs.islands;
  }
  if (layout !== undefined) options.layout = layout;
  if (overrides.i18n !== undefined) {
    options.i18n = {
      locales: [...overrides.i18n.locales],
      defaultLocale: overrides.i18n.defaultLocale,
    };
  }
  if (overrides.viewTransition !== undefined) options.viewTransition = overrides.viewTransition;
  if (overrides.tailwind !== undefined) options.tailwind = overrides.tailwind;
  if (overrides.speculation !== undefined) options.speculation = overrides.speculation;
  if (overrides.build?.manifestBudget !== undefined) {
    options.build = { ...options.build, manifestBudget: { ...overrides.build.manifestBudget } };
  }
  const lang = headBlock?.lang;
  if (title !== null || lang !== undefined) {
    options.html = {
      ...(title === null ? {} : { title }),
      ...(lang === undefined ? {} : { lang }),
    };
  }
  const corsOrigin = overrides.middleware?.corsOrigin;
  const inlineMiddleware = (inline['middleware'] ?? undefined) as FrameworkOptions['middleware'];
  if (corsOrigin !== undefined || inlineMiddleware !== undefined) {
    options.middleware = {
      ...inlineMiddleware,
      ...(corsOrigin === undefined ? {} : { corsOrigin }),
    };
  }
  // `packageIslands`
  // additionally becomes the SSR externalization list: a package whose island
  // modules the build admits must be BUNDLED, not imported at run time, and the
  // config surface deliberately has no separate key for that derivation. The
  // EXPLICIT entries derive it here; scan-time-derived packages are appended by
  // the scan (plugin-scanners) once the derivation knows them.
  const headScripts = HEAD_INJECT_FIELDS.scripts(headBlock?.scripts);
  const headStylesheets = HEAD_INJECT_FIELDS.stylesheets(headBlock?.stylesheets);
  const packageIslands =
    overrides.packageIslands ??
    (inline['packageIslands'] as string[] | 'auto' | 'manual' | undefined);
  // Only an array carries explicit packages; 'auto' and 'manual' name the
  // derivation mode and contribute none (spreading the string would smear its
  // characters into the list).
  const explicitPackageIslands = Array.isArray(packageIslands) ? packageIslands : [];
  const derivedNoExternal = explicitPackageIslands.length > 0 ? explicitPackageIslands : undefined;
  if (packageIslands !== undefined) {
    options.packageIslands = Array.isArray(packageIslands) ? [...packageIslands] : packageIslands;
  }
  if (derivedNoExternal !== undefined) {
    // The derivation ADDS: a caller that stated its own `ssr.noExternal` on
    // the inline face keeps every entry, with the declared packages appended
    // (deduplicated). Replacing the list would silently un-bundle a package
    // the caller asked to bundle.
    const inlineNoExternal = (inline['ssr'] as { noExternal?: (string | RegExp)[] } | undefined)
      ?.noExternal;
    options.ssr = {
      ...options.ssr,
      noExternal: [...new Set([...(inlineNoExternal ?? []), ...derivedNoExternal])],
    };
  }

  const headConventionPath = conventionHeadPath(dirs.base);
  const headConventionFile = existsSync(join(root, headConventionPath)) ? headConventionPath : null;
  if (headConventionFile !== null) {
    conventions.push({ path: headConventionFile, provides: 'head' });
  }

  return {
    options,
    headAssets: { headFragments, scripts: headScripts, stylesheets: headStylesheets },
    configFile,
    // Resolution order is an implementation detail; the reported list is
    // sorted so logs/tests are deterministic.
    conventions: conventions.toSorted((a, b) => a.path.localeCompare(b.path)),
    headConventionFile,
  };
}

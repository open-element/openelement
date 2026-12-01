/**
 * The UnoCSS style provider (alpha15 stage 2B).
 *
 * WHAT THIS ADAPTER IS. UnoCSS is a real third-party engine, reached through
 * its own public API: `createGenerator` from `unocss`, `loadConfig` from
 * `@unocss/config` (the same loader the official CLI and Vite plugin use), the
 * official `presetWind4` for the `tailwind4` dialect, and the generator's own
 * `applyExtractors` for source scanning. This module writes no utility grammar,
 * mocks no compiler and hardcodes no CSS: every rule in an emitted sheet was
 * produced by UnoCSS from a token the framework handed it, or by the resolved
 * preset's own theme/preflight layers.
 *
 * THE TWO SHEETS.
 *
 * - COMPONENT sheet — `generate(candidates, { preflights: false })`: the
 *   utilities a shadow root's admitted class tokens need. No preflight: a
 *   reset inside a component's own shadow tree would change every existing
 *   component's rendering. The theme VARIABLES a shadow tree consumes are the
 *   document sheet's (`:root, :host`), and custom properties inherit across
 *   the shadow boundary — one theme source for the whole document, exactly
 *   like the application's own tokens.
 *
 * - DOCUMENT sheet — the resolved config's preflight layers (properties +
 *   theme, plus the base reset when the plan says the document belongs to the
 *   application) followed by the utilities compiled from the admitted
 *   candidates AND the tokens the generator's own extractors find in the
 *   module texts the framework walked. That division is the port's whole
 *   point: the framework traverses its graph and delivers the bytes; UnoCSS
 *   decides what a token means.
 *
 * RESET POLICY. `documentReset` is the one fact the application owns
 * (`ResolvedStylePlan.documentReset`). When the framework installs its default
 * preset — which it does exactly when the project carries no `uno.config.ts`
 * — that policy rides the preset's own `preflights.reset` option. When the
 * project DOES carry a configuration, its presets are the application's own
 * and its reset choice is the application's (`uno.config.ts` is where an
 * UnoCSS application states its preflight policy); the automatic-mode
 * guarantee still holds because automatic mode by definition has no
 * application declaration and therefore no application preset set.
 *
 * THEME SOURCES. Declared `theme` sources are plain CSS and are included with
 * their own meaning intact: an UnoCSS sheet is real CSS by the time it exists,
 * so a token/role file (Open Props, a package's `:root` block) needs no
 * engine-specific transform — this is what makes the theme source independent
 * of the utility generator. What the source cannot carry verbatim is resolved,
 * never transformed: its `@import`s are inlined (every occurrence, conditions
 * intact) and its relative `url()` targets are rebased onto the sheet's
 * compile base so the referenced files are emitted beside it. A source that
 * carries Tailwind's `@theme` at-rule is the one shape this adapter cannot
 * honour (nothing would compile it and the roles would be silently absent), so
 * it fails closed and names both supported shapes.
 *
 * FAILURE POSTURE. Failures keep their codes: a missing peer, an unloadable
 * configuration, a declared source that cannot be resolved, a `@theme` source
 * this adapter cannot compile, and a document sheet that compiles to nothing at
 * all. A COMPONENT sheet that compiles to nothing is not in that list — a
 * zero-match compile is the engine's answer for an application's own native-CSS
 * hooks, and it is delivered as the empty sheet it is.
 */

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { isAbsolute, join, resolve } from 'pathe';
import { PresetErrorCode, buildError } from '../../../internal/error-codes.ts';
import type { StyleSheetCompileInput, StyleProvider } from '../style-provider.ts';
import type { ResolvedStyleSelection } from '../style-plan.ts';
import { newInlineState, readThemeSource } from './unocss-theme-sources.ts';

/** The generator surface this adapter consumes (the official public shape). */
interface UnoGeneratorLike {
  applyExtractors(code: string, id?: string): Promise<Set<string>>;
  generate(
    tokens: Iterable<string>,
    options: { preflights: boolean },
  ): Promise<{ css: string; matched: Set<string> }>;
}

/** The resolved-config loader's contract (the official `@unocss/config`). */
interface UnoConfigModule {
  /**
   * `sources` is the set of files the configuration was read from, and it is
   * what the engine's own dev plugin watches (`@unocss/vite`'s
   * `ConfigHMRPlugin`). The installed versions hand these back as plain paths
   * — `unconfig`, which `@unocss/config` delegates to, returns `string[]` —
   * while the loader's public type describes `{ filepath }` records. Both
   * shapes are accepted here because only the running version knows which it
   * is, and reading the wrong one silently yields an empty watch list.
   */
  loadConfig(
    cwd: string,
    configOrPath?: string,
    extraConfigSources?: unknown[],
  ): Promise<{
    config: Record<string, unknown>;
    sources: Array<string | { filepath?: string }>;
  }>;
}

/** The `unocss` package's public surface, as this adapter uses it. */
interface UnocssModule {
  createGenerator(config: Record<string, unknown>): Promise<UnoGeneratorLike>;
  presetWind4(options?: Record<string, unknown>): unknown;
}

/** One compiled UnoCSS sheet plus the files whose change would move it. */
interface UnoCompile {
  readonly generator: UnoGeneratorLike;
  readonly watchFiles: readonly string[];
  /**
   * The document sheet's static head: the declared CSS sources. Read per
   * compile (never cached at construction) so a dev edit to a token file
   * moves the served sheet.
   */
  readonly documentPrefix: () => string;
}

/**
 * Load the `unocss` package from the APPLICATION's own resolution — never from
 * the router's tree, so a packed consumer's declared dependency is what runs.
 * Fails closed with the entry seam's coded error when the peer is missing.
 */
function resolveUnocssEntry(root: string): string {
  try {
    return createRequire(join(root, 'package.json')).resolve('unocss');
  } catch (cause) {
    throw buildError(
      PresetErrorCode.UNOCSS_UNRESOLVABLE,
      '[unocss] the unocss option is enabled but the `unocss` package is not resolvable from ' +
        `the project root (${root}). Install it in the application: \`unocss\` is an optional ` +
        'peer of @openelement/router.',
      { cause: cause instanceof Error ? cause : undefined },
    );
  }
}

async function loadUnocss(root: string): Promise<UnocssModule> {
  return (await import(pathToFileURL(resolveUnocssEntry(root)).href)) as UnocssModule;
}

/** Load the official configuration loader from the peer's own dependency tree. */
async function loadConfigModule(unocssEntry: string): Promise<UnoConfigModule> {
  const require = createRequire(unocssEntry);
  let entry: string;
  try {
    entry = require.resolve('@unocss/config');
  } catch (cause) {
    throw buildError(
      PresetErrorCode.UNOCSS_CONFIG_UNLOADABLE,
      '[unocss] the installed `unocss` package carries no resolvable config loader ' +
        '(@unocss/config), so the project configuration cannot be read.',
      { cause: cause instanceof Error ? cause : undefined },
    );
  }
  return (await import(pathToFileURL(entry).href)) as UnoConfigModule;
}

/** Resolve one declared `unocss.config` path against the application root. */
function resolveDeclaredConfigPath(root: string, declared: string): string {
  const file = isAbsolute(declared) ? declared : resolve(root, declared);
  if (!existsSync(file)) {
    throw buildError(
      PresetErrorCode.UNOCSS_CONFIG_UNRESOLVED,
      `[unocss] the declaration names the configuration "${declared}", but the project does ` +
        `not carry it (resolved: ${file}). Correct the path, or omit \`config\` to let UnoCSS ` +
        'search for its conventional file names (uno.config.ts and friends) from the project root.',
    );
  }
  return file;
}

/**
 * Build the resolved configuration for one plan: the project's own config when
 * it carries one (loaded through the official loader, including its
 * `sources` for the watch list), else the framework default.
 */
async function resolveUnoConfig(
  root: string,
  plan: ResolvedStyleSelection,
  declaredConfig: string | undefined,
): Promise<{
  config: Record<string, unknown>;
  watchFiles: string[];
  /** True when the framework's own default preset set was installed. */
  defaultPreset: boolean;
}> {
  // The peer's own resolution first: a missing engine is the coded
  // UNOCSS_UNRESOLVABLE diagnostic, never the resolver's raw MODULE_NOT_FOUND.
  const unocssEntry = resolveUnocssEntry(root);
  const { loadConfig } = await loadConfigModule(unocssEntry);
  const declared =
    declaredConfig === undefined ? undefined : resolveDeclaredConfigPath(root, declaredConfig);
  // A configuration file that exists but cannot be LOADED (a syntax error, a
  // throwing module) is the same coded class as one the generator rejects
  // (#1616): the recovery channels downstream report by code, so the loader's
  // raw failure is wrapped into the envelope dialect here.
  let loaded: Awaited<ReturnType<typeof loadConfig>>;
  try {
    loaded = await loadConfig(root, declared);
  } catch (cause) {
    throw buildError(
      PresetErrorCode.UNOCSS_CONFIG_UNLOADABLE,
      `[unocss] the project UnoCSS configuration could not be loaded` +
        ` (${root}${declared === undefined ? '' : `, config: ${declared}`}).`,
      { cause: cause instanceof Error ? cause : undefined },
    );
  }
  const watchFiles = loaded.sources
    .map((source) => (typeof source === 'string' ? source : source.filepath))
    .filter((file): file is string => typeof file === 'string' && file !== '');
  const ownPresets = Array.isArray(loaded.config.presets) && loaded.config.presets.length > 0;
  if (ownPresets) return { config: loaded.config, watchFiles, defaultPreset: false };
  const unocss = await loadUnocss(root);
  return {
    config: { ...loaded.config, presets: [unocss.presetWind4()] },
    watchFiles,
    defaultPreset: true,
  };
}

/**
 * The generator for one compile, with the framework's ONE policy decision
 * applied where that decision lives for this engine: the default preset's
 * `preflights.reset`, which is the plan's `documentReset`.
 */
async function buildGenerator(
  root: string,
  plan: ResolvedStyleSelection,
  declaredConfig: string | undefined,
): Promise<UnoCompile> {
  const { config, watchFiles, defaultPreset } = await resolveUnoConfig(root, plan, declaredConfig);
  const unocss = await loadUnocss(root);
  const resolved = defaultPreset
    ? {
        ...config,
        presets: [unocss.presetWind4({ preflights: { reset: plan.documentReset } })],
      }
    : config;
  let generator: UnoGeneratorLike;
  try {
    generator = await unocss.createGenerator(resolved);
  } catch (cause) {
    throw buildError(
      PresetErrorCode.UNOCSS_CONFIG_UNLOADABLE,
      '[unocss] the resolved UnoCSS configuration was rejected by the generator ' +
        `(${root}${declaredConfig === undefined ? '' : `, config: ${declaredConfig}`}).`,
      { cause: cause instanceof Error ? cause : undefined },
    );
  }
  const documentPrefix = (): string => {
    // One walk state across the declared sources: the byte cache is shared (a
    // file two sources import is read once), and each source is its own root —
    // its chain is fully unwound before the next begins, so the cycle guard
    // stays per-chain.
    const state = newInlineState();
    return plan.theme
      .map(
        (source) =>
          `/* declared style source: ${source} */\n${readThemeSource(root, source, state)}`,
      )
      .join('\n');
  };
  return { generator, watchFiles, documentPrefix };
}

/**
 * The document sheet's emptiness guard.
 *
 * A COMPONENT sheet may legitimately be empty: the engine compiled the
 * candidate set successfully and matched nothing, which is exactly what an
 * application's own native-CSS hooks are — a class it styles itself is not a
 * utility request. Reading the candidate count as evidence that a rule must
 * exist turned that answer into a false failure, so the guard lives only where
 * the engine is expected to produce a layer unconditionally.
 *
 * The document sheet carries the resolved preset's preflight layers (theme
 * variables, `@property` declarations, and the base reset when the application
 * owns the document), so an enabled pipeline that produces nothing at all has
 * produced no theme either — that is a defect of the adapter, never silence.
 */
function assertDocumentCompiled(css: string): string {
  if (css.trim() !== '') return css;
  throw buildError(
    PresetErrorCode.UNOCSS_EMPTY_COMPILE,
    '[unocss] the document sheet compiled to no CSS. An enabled entry always carries the ' +
      'resolved preset’s preflight layers (theme variables at minimum), so an empty compile ' +
      'is a defect of the adapter, never a silently unstyled document.',
  );
}

/**
 * Create the UnoCSS adapter for one build or dev server. Constructing it
 * loads the peer and the project configuration, so the caller constructs it
 * exactly when the plan selected UnoCSS.
 */
export async function createUnocssProvider(
  root: string,
  plan: ResolvedStyleSelection,
  declaredConfig: string | undefined,
): Promise<StyleProvider> {
  const compile = await buildGenerator(root, plan, declaredConfig);
  const { generator, watchFiles, documentPrefix } = compile;

  /** Tokens from the module texts the framework walked, via UnoCSS's extractors. */
  const extractFromSources = async (
    sources: StyleSheetCompileInput['sources'],
  ): Promise<string[]> => {
    const tokens = new Set<string>();
    for (const [id, code] of sources) {
      // The provider's OWN extractor: the framework never tokenizes source.
      for (const token of await generator.applyExtractors(code, id)) tokens.add(token);
    }
    return [...tokens];
  };

  return {
    id: 'unocss',
    dialects: ['tailwind4'],
    documentDelivery: 'generated',
    componentSheetSpecifier: 'virtual:open-unocss-components',
    documentSheetModule: 'virtual:open-unocss-document',
    watchFiles,

    async compileComponents({ candidates }) {
      // A zero-match compile is an answer, not a failure: the engine compiled
      // every admitted candidate and none of them is a utility the application
      // asked the engine to produce. An empty sheet is the delivery for it.
      if (candidates.length === 0) return '';
      const { css } = await generator.generate(candidates, { preflights: false });
      return css;
    },

    async compileDocument({ candidates, sources }) {
      const extracted = await extractFromSources(sources);
      const tokens = [...new Set([...candidates, ...extracted])];
      const { css } = await generator.generate(tokens, { preflights: true });
      // The preflight layers (properties + theme, and the base reset when the
      // application owns the document) exist even with no token at all: an
      // enabled pipeline with zero matched utilities still ships the theme the
      // declared roles live in.
      const sheet = [documentPrefix(), css].filter((part) => part.trim() !== '').join('\n');
      return assertDocumentCompiled(sheet);
    },
  };
}

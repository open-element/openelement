/**
 * ONE reader for "is this module a component, and what did it declare?".
 *
 * WHY THIS MODULE EXISTS. The pure-object sidecar
 * (`export const openElement = { ... }`) is the authored identity of a
 * generated component.
 * Before this module, four build passes each called the parser themselves and
 * each interpreted the result differently:
 *
 *   - the island scan (path-derived tag, authored root, styles admission),
 *   - the static-component scan (page-local components: tag, host producer),
 *   - the declared-tag scan (page-local tags for the site resolver),
 *   - the style-edge walk (page-local components' declared sheets).
 *
 * Eight call sites, four interpretations, one fact. That is how the same module
 * came to be classified as a class page by one pass and compiled as a generated
 * element by another (P-4), and how a page-local component's sheets were
 * registered twice under two spellings (P-2b).
 *
 * THE RULE, STATED ONCE. A module is a generated component when it carries the
 * sidecar and the sidecar names a tag (explicit `tag`, or a tag the caller
 * DERIVES from a convention). The islands directory is a TAG SOURCE, not an
 * admission gate: an island's tag comes from its path, a page-local component's
 * from its sidecar. Every pass asks this module for the identity and then uses
 * the fields it needs; none re-reads the sidecar.
 *
 * The parser is still `readIslandConfig` — the ONE static parser, which the
 * island scan owns. This module adds no second grammar; it adds one answer.
 */

import ts from '@openelement/compiler/internal/typescript';
import { analyzeSourceFileLiveness, collectSideEffectCssImports } from '@openelement/compiler';
import type { ModuleScanSources } from './scan-module-sources.ts';
import { readIslandConfig, type StaticIslandConfig } from './ssg/island-sidecar-config.ts';

/** The descriptor root a component declares, as the site fact spells it. */
export type DeclaredRoot = 'light' | 'shadow' | 'closed';

/** What a module's authored sidecar declares. */
export interface ComponentDeclaration {
  /** True: the module carries the sidecar at all. */
  readonly declared: true;
  /**
   * The tag the sidecar pins, or undefined when it pins none (an island: its tag
   * is its path's; a page-local component without `tag` has no identity at all,
   * which is why the caller's derived tag is required in that case).
   */
  readonly tag: string | undefined;
  /**
   * The descriptor root the author pinned, or undefined when they pinned none
   * (the shell applies its light default).
   */
  readonly root: DeclaredRoot | undefined;
  /** The authored `.css` specifiers, in authored order (validated by the scan). */
  readonly styles: readonly string[];
  /** The raw sidecar record, for a caller that needs a field this type omits. */
  readonly config: StaticIslandConfig;
}

/**
 * Whether a sidecar under the component directory describes a path-addressed
 * island (Beta 3 unifies components and islands in `app/components/`).
 *
 * - An explicit `tag` that differs from the path-derived tag is an authored
 *   component identity (page-local or shared static component).
 * - An explicit `tag` equal to the derived tag with NO delivery keys
 *   (`hydrate`/`ssr`/`dsd`) is likewise an authored static component: the
 *   tag was declared explicitly rather than left to the path convention.
 * - A sidecar without `tag` keeps the path-derived island convention; a sidecar
 *   with delivery keys and a matching tag is an island as well.
 */
export function isPathOwnedIslandConfig(
  config: Pick<StaticIslandConfig, 'tag' | 'hydrate' | 'ssr' | 'dsd'>,
  derivedTag: string,
): boolean {
  if (config.tag !== undefined && config.tag !== derivedTag) return false;
  if (
    config.tag !== undefined &&
    config.hydrate === undefined &&
    config.ssr === undefined &&
    config.dsd === undefined
  ) {
    return false;
  }
  return true;
}

/**
 * The result of asking. Three states, because the three CFM outcomes are
 * genuinely different and every consumer must handle each one explicitly:
 *
 * - `absent` — no sidecar: the module belongs to another lane (class page, page,
 *   plain module). Never an error, never a note.
 * - `invalid` — the sidecar is there but unreadable: the authored diagnostic is
 *   the TRANSFORM's to report on the modules it compiles, so a scan reports a
 *   note and moves on instead of aborting route discovery for the whole app.
 * - `declared` — a usable identity.
 */
export type ComponentDeclarationReading =
  | { readonly kind: 'absent' }
  | { readonly kind: 'invalid'; readonly reason: string }
  | { readonly kind: 'declared'; readonly declaration: ComponentDeclaration };

/**
 * A cheap, SOUND prefilter: almost every module has no sidecar, and the parser
 * builds a full `SourceFile` per call. The sidecar is always an `openElement`
 * export, so that literal token keeps the prefilter sound.
 */
export function mayDeclareComponent(source: string): boolean {
  if (source.includes('openElement')) return true;
  // Zero-sidecar components: a cheap sound prefilter over the live-trigger
  // surface. Static server components (no trigger) stay absent without a
  // parse, exactly as before.
  if (!/<[A-Za-z]/.test(source)) return false;
  return /\b(?:signal|computed|effect|batch|untrack|onConnect|onDispose|onError|onPropertyChange|ref|useHost|useFormInternals|emit|provideContext|useContext)\s*\(|(?:^|[\s<{])on[A-Z][A-Za-z]*\s*=|(?:^|[\s<{])ref\s*=|shadowrootmode|<[A-Z]|\{\.\.\./.test(
    source,
  );
}

/**
 * The TSX AST of one module for the sidecar reader: the scan pass's ONE parse
 * when the caller owns a pass (DUP-06 — the island scan, the declared-tag scan,
 * the static-component scan and the style walk read the same module's sidecar),
 * else a local parse. The AST is only a parse cache: the sidecar grammar and
 * the answer stay `readIslandConfig`'s.
 */
export function sidecarSourceFile(
  source: string,
  file: string,
  sources: ModuleScanSources | undefined,
): ts.SourceFile {
  if (sources?.sourceFile !== undefined) {
    return sources.sourceFile(file, source, ts.ScriptKind.TSX);
  }
  return ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
    ts.ScriptKind.TSX,
  );
}

/**
 * Read one module's component declaration.
 *
 * `fallbackTag` is the caller's convention-derived tag (an island's path tag).
 * It is only a FALLBACK: a sidecar that pins `tag` wins, and a module with no
 * fallback and no pinned tag is `absent` — it has no identity to admit.
 *
 * Request the pass AST only after the text prefilter admits a possible sidecar.
 */
export function readComponentDeclaration(
  source: string,
  fallbackTag?: string,
  file?: string,
  sources?: ModuleScanSources,
): ComponentDeclarationReading {
  if ((fallbackTag === undefined || fallbackTag === '') && !mayDeclareComponent(source)) {
    return { kind: 'absent' };
  }
  const sourceFile = file === undefined ? undefined : sidecarSourceFile(source, file, sources);
  if (!source.includes('openElement')) {
    return readZeroSidecarDeclaration(source, fallbackTag, file, sourceFile);
  }
  let config: StaticIslandConfig;
  try {
    const parsed = readIslandConfig(source, sourceFile);
    if (parsed === null) return { kind: 'absent' };
    config = parsed;
  } catch (error) {
    return { kind: 'invalid', reason: error instanceof Error ? error.message : String(error) };
  }
  const tag = config.tag ?? fallbackTag;
  if (tag === undefined) return { kind: 'absent' };
  const cssImports = collectSideEffectCssImports(
    sourceFile ??
      ts.createSourceFile(
        'island-module.tsx',
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      ),
  );
  const styles = [...(config.styles ?? [])];
  for (const specifier of cssImports) {
    if (!styles.includes(specifier)) styles.push(specifier);
  }
  return {
    kind: 'declared',
    declaration: {
      declared: true,
      tag,
      // Three spellings, three states (F16): collapsing `closed` into `shadow`
      // here would make the compiler emit an OPEN root for an encapsulated one.
      root:
        config.root === 'closed'
          ? 'closed'
          : config.root === 'shadow'
            ? 'shadow'
            : config.root === 'light'
              ? 'light'
              : undefined,
      styles,
      config: styles.length === (config.styles?.length ?? 0) ? config : { ...config, styles },
    },
  };
}

/**
 * ADR-0207 §1/§2: a zero-sidecar component is admitted when the shared
 * compiler liveness classifier proves it live, or when a convention caller
 * supplies its layout fallback tag (a layout is a host shell even when its
 * function is static). Non-layout static components stay pure server
 * components (absent here); unprovable liveness is reported invalid and the
 * transform fails closed with the located compiler diagnostic.
 */
function readZeroSidecarDeclaration(
  source: string,
  fallbackTag: string | undefined,
  file: string | undefined,
  sourceFile: ts.SourceFile | undefined,
): ComponentDeclarationReading {
  const parsed =
    sourceFile ??
    ts.createSourceFile(
      'island-module.tsx',
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
  const liveness = analyzeSourceFileLiveness(parsed, {
    file: file ?? parsed.fileName,
  });
  if (liveness.diagnostics.length > 0) {
    const first = liveness.diagnostics[0]!;
    return {
      kind: 'invalid',
      reason: `${first.code}: ${first.message}`,
    };
  }
  const live = liveness.components.filter((component) => component.liveness === 'live');
  const tag = fallbackTag;
  if (tag === undefined || tag === '') return { kind: 'absent' };
  const defaultComponent = liveness.components.find(
    (component) => component.exportName === 'default',
  );
  // A configured layout is rendered through its host tag by the layout plan,
  // so a static zero-sidecar DEFAULT-exported function component is a host
  // too. Non-layout static components still have no fallback tag here.
  const root = defaultComponent ?? live[0];
  if (root === undefined) return { kind: 'absent' };
  const rootMode: DeclaredRoot =
    root.rootMode === 'shadow-open'
      ? 'shadow'
      : root.rootMode === 'shadow-closed'
        ? 'closed'
        : 'light';
  const cssImports = collectSideEffectCssImports(parsed);
  const zeroConfig: StaticIslandConfig = {
    root: rootMode,
    hydrate: 'load',
    ...(cssImports.length === 0 ? {} : { styles: cssImports }),
  };
  return {
    kind: 'declared',
    declaration: {
      declared: true,
      tag,
      root: rootMode,
      styles: cssImports,
      config: zeroConfig,
    },
  };
}

/** The site fact a PAGE-LOCAL generated component declares (its sidecar identity). */
export interface PageLocalGeneratedSite {
  readonly tagName: string;
  readonly root: 'light' | 'shadow' | 'closed';
}

/**
 * The site fact a page-local generated component declares, or undefined when the
 * module is not one.
 *
 * A page-local component is neither an island (no islands-dir path) nor a route
 * (its host is a nested tag), so its sidecar is its whole identity. It is read
 * here — the ONE declaration reader — so the style walk cannot disagree with the
 * scans that admit the same module, and the AST comes from the scan pass's parse
 * memo (DUP-06) like every other sidecar reader.
 */
export function readPageLocalGeneratedSite(
  source: string,
  file: string,
  sources: ModuleScanSources | undefined,
  fallbackTag?: string,
): PageLocalGeneratedSite | undefined {
  const reading = readComponentDeclaration(source, fallbackTag, file, sources);
  if (reading.kind !== 'declared' || reading.declaration.tag === undefined) return undefined;
  return { tagName: reading.declaration.tag, root: reading.declaration.root ?? 'light' };
}

// Single-file cohesion is a deliberate trade against small-parts granularity (comply-or-explain, design-principles.md:16-19): the authored-sheet channel is ONE artifact lifecycle — registry edge, `\0`-virtual graph id, one Vite-processed text, content hash, emitted `.css` name, client asset manifest entry, SSR-declared URL, dev-server resource and the adapters handed to the module graph must all name the same sheet — so the resolve/load/transform/emit/serve phases live together instead of forking that identity; the boundary is that this file owns only that channel (the compiler requests edges, the runtime adopts sheets) and never renders or executes component code, and every path fails closed on an edge it cannot attribute.
/**
 * The style-edge intercept (#1558; the #1553 protocol after the file-based
 * authoring retirement). The router client build is the sole owner of the
 * emitted `.css` artifact: `emitFile`, content hash, file name, manifest
 * mapping and the sheet adapter handed back to the module graph (the
 * three-owner seam split's middle owner — the compiler only requests, the
 * runtime only adopts).
 *
 * The compiled-element transform registers every authored `.css` import edge
 * of a compiled module in element's style-edge registry, keyed by the module
 * id the resolver lands on. This plugin intercepts those edges at
 * `enforce: 'pre'` — before vite's CSS plugin, which would serve a shadow
 * component's sheet as a document-level channel it can never reach shadow
 * trees through. A `.css` import from a module with no registered edges is a
 * plain app stylesheet and passes through untouched; a `.css` import from a
 * tracked module with no edge entry is a defect and fails closed.
 *
 * The sheet's text lives in exactly one place — the authored file (P6), read
 * through ONE processing path for every half: Vite's own CSS pipeline (its
 * `?inline` CSS module — `@import` dependencies expanded, `url()` targets
 * emitted and rewritten, the project's PostCSS chain applied), plus the one
 * scope decision. The client build emits those bytes content-hashed (resolving
 * Vite's asset placeholders in `generateBundle`), the SSR build declares the
 * emitted URL, and the dev server serves the same processed bytes from a real
 * `text/css` resource. There is no second copy of the text anywhere in the
 * protocol, so there is nothing to reconcile.
 *
 * The graph id handed to the bundler is a `\0`-virtual id whose encoded key
 * carries no path shape and whose terminal suffix is `.js` — never the
 * `.css` id itself: the toolchain infers the module type from the id's
 * extension suffix, and a `.css`-suffixed id is processed as a CSS module —
 * the load result is ignored and the build fails with MISSING_EXPORT
 * (reproduced on vite 8.0.16 / rolldown 1.0.3; `moduleType` on the resolveId
 * result does not override it). See the GRAPH_ID_PREFIX doc for the chunking
 * side of the same fact.
 *
 * One adapter form, with the platform evidence on record:
 *
 * - FETCH: `fetch()` + `CSSStyleSheet.replace()`, guarded by top-level await
 *   so the sheet is fully parsed before any importing island module evaluates
 *   (a rejected fetch/replace fails the importing module too — fail closed).
 *   Constructable stylesheets are universal in 2026.
 *
 * The native CSS Module Script form (`import ... with { type: 'css' }`) is
 * deliberately NOT emitted: rolldown 1.0.3 hard-fails it at MISSING_EXPORT,
 * Safari has no CSS module scripts through Safari 27 (#1553 App. C), and
 * webpack silently inlines the CSS back into the JS chunk, breaking the
 * zero-inline guarantee. The adapter is bundled, so a runtime probe cannot
 * choose between two build-time module shapes; keeping a second generator
 * inert was dead code, not a capability option. The full platform support
 * matrix is recorded in the island style asset protocol decision record,
 * which is repository documentation and is not shipped in this package.
 *
 * Neither adapter ever touches `document.head`: the sheet travels to its
 * consumer as a stylesheet object (a shadow root adopts it, a light root
 * adopts it on the document — alpha15 S lane S-C1.2), and a document-head
 * sink is not a delivery form of this protocol at all.
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { BuildEnvironment, createIdResolver, type Plugin, type ViteDevServer } from 'vite';
import {
  analyzeModuleSemantics,
  type ClassCandidateRegistry,
  compileGeneratedElementCrossModuleIfAdmitted,
  compileGeneratedElementIfAdmitted,
  compileServerComponentIfAdmitted,
  prepareServerComponentImports,
  readCompiledArtifactStyles,
  getStyleRequest,
  hasStyleImporter,
  type GeneratedComponentModuleResolver,
  type RegisteredStyleRequest,
  registerStyleEdges,
  stableModuleId,
  styleRequestModuleId,
  styleRequestsForImporter,
} from '@openelement/compiler';
import { ROUTER_MODULE_VOCABULARY } from '@openelement/protocol/module-vocabulary';
import { resolveViteServerComponentSource } from './server-component-host.ts';
import { islandStyleScopeTag, type IslandStyleDeclaration } from './island-style-declarations.ts';
import { walkModuleGraph, type ModuleWalkResolver } from './module-graph-walk.ts';
import { registerArtifactCandidates } from './collect-shadow-candidates.ts';
import { findBuildWorkspaceRootOrUndefined } from '../workspace-alias.ts';
import {
  STYLE_SHEET_LIVE,
  STYLE_SHEET_READY,
  STYLE_SHEET_URL,
} from '@openelement/protocol/style-sheet';
import { buildError, ClientBuildErrorCode } from '../../internal/error-codes.ts';
import { scopeLightRootCss } from './light-css-scope.ts';
import { islandStyleDeclarations } from './island-style-declarations.ts';
import { readComponentDeclaration } from './component-declaration.ts';
import { dirname as posixDirname, relative as posixRelative } from 'pathe';
import { owningPackageName, packageNameAt } from './package-identity.ts';

/**
 * The `\0`-virtual graph id prefix. The registry key rides base64url-encoded
 * (terminal `.js` appended): the bundler infers the module type from the id's
 * extension suffix, and the client build's island chunk-grouping rules match
 * on path segments (`/<islandsDir>/`) — a raw-key graph id would be typed as
 * a CSS module (load result ignored, MISSING_EXPORT) and grouped into a
 * nonsense `<sheet>.css` chunk. The encoding makes the graph id path-free and
 * JS-typed while the key round-trips exactly.
 */
const GRAPH_ID_PREFIX = '\0oe-style-asset:';

/** Length of the content-hash slice carried in the emitted file name. */
const HASH_SLICE = 12;

/** One emitted style asset, recorded by the client build for downstream joins. */
export interface StyleAssetRecord {
  /** The emitted file name, dist/client-relative (`assets/<hash>.css`). */
  readonly fileName: string;
  /** SHA-256 hex of the emitted bytes — the manifest's content address. */
  readonly hash: string;
}

/** SHA-256 hex of one asset's bytes (the manifest-recorded form). */
export function styleAssetHash(source: string): string {
  return createHash('sha256').update(source, 'utf8').digest('hex');
}

/**
 * The emitted asset's file name: content-addressed, deterministic. Islands
 * carrying the same sheet bytes share one asset — identical names fold in the
 * emitter (deduplicated per build below) and in the manifest's `styles` URL
 * set, so multi-island reuse is the same hashed bytes, not copies. Pruning
 * granularity vs cache reuse stays #1548's product decision;
 * the protocol only guarantees the cache key is the content.
 */
export function styleAssetFileName(source: string): string {
  return `assets/${styleAssetHash(source).slice(0, HASH_SLICE)}.css`;
}

/** The virtual graph id for one style edge (module doc: why the encoding). */
export function styleAssetGraphId(registryKey: string): string {
  return `${GRAPH_ID_PREFIX}${Buffer.from(registryKey, 'utf8').toString('base64url')}.js`;
}

/** The registry key encoded in a graph id, or undefined for foreign ids. */
export function styleAssetRegistryKey(graphId: string): string | undefined {
  if (!graphId.startsWith(GRAPH_ID_PREFIX) || !graphId.endsWith('.js')) return undefined;
  try {
    return Buffer.from(graphId.slice(GRAPH_ID_PREFIX.length, -'.js'.length), 'base64url').toString(
      'utf8',
    );
  } catch {
    return undefined;
  }
}

/**
 * The fetch adapter module for one emitted asset.
 *
 * Default export: the `CSSStyleSheet` for this sheet, created synchronously so
 * a compiled class can bind it in `static styles` without waiting — the class
 * export then leaves the asynchronous module-evaluation chain that delays it
 * behind this asset (the WebKit overlapping-evaluation race, KR-2). The rules
 * land through `replace()` afterwards, and readiness is recorded on the sheet
 * under the protocol's {@linkcode STYLE_SHEET_READY} key so the element runtime
 * can hand the styles to connected roots and gate SSR fallback removal.
 *
 * The URL comes from `import.meta.ROLLUP_FILE_URL_<referenceId>` — the bundler
 * rewrites it to the final hashed asset URL relative to the importing chunk, so
 * the adapter never hardcodes the output layout.
 */
export function fetchSheetAdapterModule(
  referenceId: string,
  comments: readonly string[] = [],
): string {
  return [
    '// <generated by open:style-assets — island style sheet adapter; do not edit>',
    ...comments,
    "// Fetch adapter: the default export is this sheet's CSSStyleSheet, created",
    '// synchronously. Rules arrive through replace(); readiness is recorded under',
    `// the protocol's "${STYLE_SHEET_READY}" key for the element runtime. Never`,
    '// document.head: a document-level node cannot reach shadow trees.',
    `const sheetUrl = import.meta.ROLLUP_FILE_URL_${referenceId};`,
    'const sheet = new CSSStyleSheet();',
    'const ready = fetch(sheetUrl)',
    '  .then((response) => {',
    '    if (!response.ok) {',
    `      throw new Error('[openElement] island style asset request failed with ' + response.status + ': ' + sheetUrl);`,
    '    }',
    '    return response.text();',
    '  })',
    '  .then((css) => sheet.replace(css));',
    '// Observed without conversion: this catch only prevents an unhandled',
    '// rejection before a root consumes the promise. The stored promise keeps its',
    '// rejected state, so a consumer that awaits it still sees the failure.',
    'void ready.catch(() => {});',
    `sheet['${STYLE_SHEET_READY}'] = ready;`,
    '// The external identity of this sheet: a root whose SSR/DSD markup',
    '// references this URL keeps that declarative link as the delivery and does',
    '// not adopt this constructable copy (alpha15 S lane) — one stylesheet',
    '// resource, one delivery, no duplicate application.',
    `sheet['${STYLE_SHEET_URL}'] = sheetUrl;`,
    'export default sheet;',
    '',
  ].join('\n');
}

/**
 * The URL-only sheet shim: the sheet carries the resource's identity and no
 * rules, because the rules are delivered by the resource itself (a declared
 * `<link>`, the browser's own parse). Both server halves use it — the SSR
 * build for an edge whose asset the client build emitted, and the dev server
 * for every edge (its delivery is the dev resource endpoint).
 */
function urlOnlySheetAdapterModule(href: string, comments: readonly string[]): string {
  return [
    '// <generated by open:style-assets — SSR style sheet adapter; do not edit>',
    ...comments,
    "import { StyleSheet } from '@openelement/element';",
    `const sheet = new StyleSheet();`,
    `sheet['${STYLE_SHEET_URL}'] = ${JSON.stringify(href)};`,
    'export default sheet;',
    '',
  ].join('\n');
}

/**
 * The dev resource URL of one authored style edge (alpha15 S lane, S-C1.3).
 *
 * Dev has no emitted asset, so the edge's own endpoint takes its place: a
 * framework-controlled path under the dev server's `.openElement` namespace,
 * carrying the CONFIGURED base (a non-root base keeps working — the URL is
 * what the SSR link and the adapter both use) and an opaque digest of the
 * registry key (the authored path is never exposed, and the scope identity —
 * which rides that key — cannot collide with another edge's).
 *
 * No version segment: the endpoint owns its response and serves fresh bytes
 * per request (`no-store`), and the sheet object is the live copy an edit
 * re-fills (see {@linkcode devSheetAdapterModule}). A versioned URL would
 * additionally churn the declared link's href, which the claim's expected
 * resource set is built from.
 */
export function devAuthoredStyleUrl(base: string, registryKey: string): string {
  const cleanBase = base.endsWith('/') ? base : `${base}/`;
  return `${cleanBase}.openElement/authored-css.${devStyleDigest(registryKey)}.css`;
}

/** The opaque, deterministic resource id of one style edge. */
export function devStyleDigest(registryKey: string): string {
  return styleAssetHash(registryKey).slice(0, HASH_SLICE + 4);
}

/** The dev resource path suffix the dev server's middleware answers. */
const DEV_AUTHORED_STYLE_PATH = /(?:^|\/)\.openElement\/authored-css\.([0-9a-f]{16})\.css$/;

/** The digest a request path names, or undefined for a foreign path. */
export function devAuthoredStyleDigestOfPath(path: string): string | undefined {
  return DEV_AUTHORED_STYLE_PATH.exec(path)?.[1];
}

/**
 * The generated dev adapter for one authored edge (S-C1.3): the module carries
 * the resource URL and nothing else — no rule text, no selector, no
 * `replaceSync` of embedded CSS.
 *
 * The sheet object is held per realm AND per edge identity
 * (`globalThis.__openElementDevStyleSheets`), so an HMR re-evaluation of this
 * module re-fills the SAME object instead of handing the roots a reference
 * they would never adopt; `replace()` then re-renders every root that holds
 * it. The holder is keyed by the edge's digest rather than by URL, so it
 * survives a URL-form change and two documents of one realm share the sheet
 * they can legally share (a sheet constructed in another realm would be
 * rejected by `adoptedStyleSheets`).
 */
export function devSheetAdapterModule(options: { url: string; identity: string }): string {
  return [
    '// <generated by open:style-assets-dev — dev authored style sheet adapter; do not edit>',
    '// The authored rules live in a real dev resource; this module carries only its',
    '// URL. One CSSStyleSheet per edge, held per realm so an HMR re-evaluation',
    '// UPDATES the same object (every root holding it re-renders) instead of',
    '// handing out a stale reference. fetch() + replace(): no DOM node, ever.',
    `const sheetUrl = ${JSON.stringify(options.url)};`,
    `const sheetId = ${JSON.stringify(options.identity)};`,
    'const holder = (globalThis.__openElementDevStyleSheets ??= new Map());',
    'let entry = holder.get(sheetId);',
    'if (entry === undefined) {',
    '  entry = { sheet: new CSSStyleSheet(), revision: 0 };',
    '  holder.set(sheetId, entry);',
    '}',
    '// One revision per evaluation: an edit that lands while an earlier fetch is',
    '// still in flight must never overwrite the newer bytes (out-of-order',
    '// settlements would otherwise apply a stale sheet).',
    'entry.revision += 1;',
    'const revision = entry.revision;',
    'const sheet = entry.sheet;',
    "const ready = fetch(sheetUrl, { headers: { accept: 'text/css,*/*;q=0.1' } })",
    '  .then((response) => {',
    '    if (!response.ok) {',
    `      throw new Error('[openElement] dev style sheet request failed with ' + response.status + ': ' + sheetUrl);`,
    '    }',
    '    return response.text();',
    '  })',
    '  .then((css) => (revision === entry.revision ? sheet.replace(css) : undefined));',
    '// Observed without conversion: the stored promise keeps its rejected state.',
    'void ready.catch(() => {});',
    `sheet['${STYLE_SHEET_READY}'] = ready;`,
    `sheet['${STYLE_SHEET_URL}'] = sheetUrl;`,
    `// The dev resource is LIVE: the adopted object is the copy an edit reaches.`,
    `sheet['${STYLE_SHEET_LIVE}'] = true;`,
    'export default sheet;',
    'if (import.meta.hot) import.meta.hot.accept(() => { /* re-evaluated: the fetch above re-fills the same sheet object */ });',
    '',
  ].join('\n');
}

/**
 * The CSS text of Vite's `?inline` CSS module — the documented "import a CSS
 * file as a string" form, whose default export is the sheet text AFTER the
 * project's CSS pipeline ran it (the project's PostCSS chain, `@import`
 * dependencies resolved, `url()` references rewritten to dev URLs).
 *
 * Reusing that pipeline is what keeps a relative asset reference working from
 * a virtual resource URL, and keeps it working IDENTICALLY in both deliveries:
 * a rewritten `url('/app/x.png')` resolves the same from a `<link>` (relative
 * to the stylesheet) and from a constructed sheet (relative to the document).
 * The module shape is asserted, never guessed — anything else fails the
 * request closed instead of serving unrelated text as a stylesheet.
 */
export function inlineCssModuleText(code: string, file: string): string {
  // The default export is the module's FIRST statement; anything a later
  // transform appends after it is not the sheet. The literal is matched as a
  // JSON string (escapes included), so the closing quote is the first
  // unescaped one — never "the last quote in the module".
  const match = /^export default ("(?:[^"\\]|\\.)*")/m.exec(code);
  if (match === null) {
    throw buildError(
      ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED,
      `Vite's ?inline CSS module for ${file} did not have the expected ` +
        `"export default <css text>" shape (got ${JSON.stringify(code.slice(0, 160))}), ` +
        'so the dev resource cannot serve it as a stylesheet',
    );
  }
  return JSON.parse(match[1]!) as string;
}

/**
 * The intercept's resolve half, shared by every channel (client build, SSR
 * build, dev). A relative `.css` import from a tracked module answers with
 * the edge's graph id; anything else passes through untouched. Fail closed:
 * a tracked importer whose `.css` edge carries no registry entry is a defect
 * (the compiled-element transform registers every edge it admits), and an
 * importer-less `.css` source is never an authored module edge.
 */
function styleEdgeResolveId(this: unknown, source: string, importer?: string): string | null {
  if (!source.endsWith('.css') || !importer) return null;
  if (!hasStyleImporter(importer)) return null;
  const registryKey = styleRequestModuleId(importer, source);
  if (!getStyleRequest(registryKey)) {
    throw buildError(
      ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED,
      `Style edge "${source}" from ${importer} carries no registry entry — the ` +
        'compiled-element transform registers every `.css` edge it admits, so a tracked ' +
        'importer with an unregistered edge is a defect. The intercept never re-inlines',
    );
  }
  return styleAssetGraphId(registryKey);
}

/**
 * The authored sheet's text as VITE's CSS pipeline produces it for this build
 * (S-C1.3 follow-up).
 *
 * A component sheet is not a document stylesheet: its bytes are consumed as an
 * emitted asset AND as the text a constructed `CSSStyleSheet` parses, so a
 * relative `url()` or an `@import` left in them resolves against the asset's
 * own location instead of the authoring file's. Vite's `?inline` CSS module is
 * the toolchain's documented form of "this file's CSS as a string" — the
 * project's PostCSS chain, `@import` dependencies expanded, relative `url()`
 * references emitted as content-addressed assets (or inlined under the
 * configured `assetsInlineLimit`) and rewritten — and it is the SAME seam the
 * dev resource endpoint reads, so dev and production serve one CSS semantics
 * from one processing path rather than two.
 *
 * The build reaches it through the plugin context (`load` +
 * `getModuleInfo`): Vite's dev server exposes the same module through
 * `environment.transformRequest`, which a build has no equivalent of. The
 * module is loaded, never imported — nothing in the bundle carries CSS text.
 */
interface SheetProcessingContext {
  load(options: { id: string }): Promise<unknown>;
  getModuleInfo(id: string): { code?: string | null } | null;
}

async function readEdgeCss(
  context: SheetProcessingContext,
  request: RegisteredStyleRequest,
): Promise<string> {
  const moduleId = `${request.file}?inline`;
  await context.load({ id: moduleId });
  const code = context.getModuleInfo(moduleId)?.code;
  if (typeof code !== 'string') {
    throw buildError(
      ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED,
      `Vite produced no ?inline CSS module for the style edge's sheet ${request.file}`,
    );
  }
  return processedEdgeCss(request, code);
}

/**
 * The authored sheet's own bytes with the scope decision applied — the SSR
 * build's text shim (no client asset exists, so there is no URL to declare).
 * It deliberately keeps Vite out of the SSR build: a server build's `url()`
 * rewriting describes the SERVER output, and this text is parsed by the
 * document/constructed-sheet consumers, so the authored spelling is the only
 * correct one. External resource coverage for URL-less sheets is #1609's
 * scope, not this seam's.
 */
async function readAuthoredEdgeCss(request: RegisteredStyleRequest): Promise<string> {
  try {
    return scopeEdgeCss(request, await readFile(request.file, 'utf8'));
  } catch (cause) {
    throw buildError(
      ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED,
      `The style edge's sheet file ${request.file} cannot be read — authored .css files are ` +
        `the protocol's only byte source (reason: ${(cause as Error).message})`,
      { cause: cause as Error },
    );
  }
}

/**
 * One edge's serving bytes from Vite's `?inline` CSS module code — the same
 * extraction for both access paths (a build's plugin context, the dev
 * server's `transformRequest`), so the scope decision and the CSS processing
 * have exactly one spelling per half.
 */
function processedEdgeCss(request: RegisteredStyleRequest, inlineCode: string): string {
  return scopeEdgeCss(request, inlineCssModuleText(inlineCode, request.file));
}

/**
 * One edge's serving bytes from an already-obtained authored text. The scope
 * decision lives here alone, so every half of the protocol — the emitted
 * asset, the SSR text shim, the dev resource endpoint — applies the same
 * boundary to whatever bytes it serves (S-C1.2, S-C1.3).
 */
function scopeEdgeCss(request: RegisteredStyleRequest, authored: string): string {
  return request.scopeTag === undefined ? authored : scopeLightRootCss(request.scopeTag, authored);
}

/**
 * The client-build plugin: intercepts style edges, emits the real `.css`
 * asset (content-addressed from the edge's serving bytes — Vite's own
 * processing of the authored file, see {@linkcode readEdgeCss}), records each
 * emission into `records` for the client asset manifest's `styles` field, and
 * hands the sheet adapter back to the module graph.
 */
export interface StyleAssetEmission {
  /** The Vite plugin (the graph's normal path). */
  readonly plugin: Plugin;
  /**
   * Emit one registered edge's asset through this build's ONE emission state
   * (S-C1.4). The server-rendered discovery pass calls this directly instead of
   * awaiting the virtual style module's own `load` hook: that nesting is the
   * reentrant load Rolldown documents as a deadlock hazard, and for a packed
   * sheet it never settled — leaving records and assets absent while the build
   * advanced and the SSR phase failed closed.
   *
   * `context` must be a plugin context, not the plugin object: the `?inline`
   * read and `emitFile` both belong to the calling hook's context.
   */
  emit(
    context: StyleAssetEmitContext,
    request: RegisteredStyleRequest,
  ): Promise<{ css: string; fileName: string; referenceId: string }>;
}

/** The plugin-context surface the shared emission needs. */
export interface StyleAssetEmitContext {
  load(options: { id: string }): Promise<unknown>;
  getModuleInfo(id: string): { code?: string | null } | null;
  emitFile(file: { type: 'asset'; fileName: string; source: string }): string;
}

export const clientStyleAssetPlugin: (
  records: Map<string, StyleAssetRecord>,
) => Plugin & Pick<StyleAssetEmission, 'emit'> = (records) => {
  // Emission dedup keyed by the content-addressed file name: identical sheet
  // bytes from several islands emit ONE asset; every adapter rewrites the
  // same file-URL reference to the same hashed URL (reproduced on
  // rolldown 1.0.3: one referenceId interpolates correctly in each module).
  const emitted = new Map<string, string>();
  return {
    name: 'open:style-assets',
    enforce: 'pre',
    // A style-asset GRAPH id (`\0oe-style-asset:<b64>.js`) is resolved to itself so
    // its `load` below can answer it. Without this arm the id is an unresolvable
    // import — measured as a 404 on the dev document as soon as a generated module
    // imported one directly (the dev live-sheet channel does exactly that).
    resolveId(source: string, importer?: string) {
      if (styleAssetRegistryKey(source) !== undefined) return source;
      return styleEdgeResolveId.call(this, source, importer);
    },
    async load(id) {
      const registryKey = styleAssetRegistryKey(id);
      if (registryKey === undefined) return null;
      const request = getStyleRequest(registryKey);
      if (!request) {
        throw buildError(
          ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED,
          `Resolved style module ${id} carries no registry entry — the edge ` +
            'disappeared between resolution and load',
        );
      }
      // One emission operation, shared with the discovery pass (below).
      const { referenceId } = await emitStyleAsset(this, request, records, emitted);
      return fetchSheetAdapterModule(referenceId);
    },
    emit: (context: StyleAssetEmitContext, request: RegisteredStyleRequest) =>
      emitStyleAsset(context, request, records, emitted),

    /**
     * Vite's CSS processing emits the files a sheet references (an image, a
     * font) and leaves its own `__VITE_ASSET__<referenceId>__` placeholder in
     * the text. Vite resolves those placeholders for the CSS it generates per
     * chunk; an asset this protocol emits is outside that pass, so the same
     * resolution runs here — with the same public API Vite uses
     * (`getFileName`: the bundler's own file-name mapping, never a second
     * hashing algorithm) and the same base rule Vite applies to CSS assets.
     *
     * The placeholder embeds the referenced file's own content hash, so the
     * sheet's file name (computed from the pre-resolution text) stays a
     * faithful content address: two different referenced assets can never
     * produce one sheet name.
     */
    generateBundle(_options, bundle) {
      const base = this.environment.config.base;
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type !== 'asset' || !fileName.endsWith('.css')) continue;
        const css =
          typeof output.source === 'string'
            ? output.source
            : Buffer.from(output.source).toString('utf8');
        if (!css.includes(ASSET_PLACEHOLDER_PREFIX)) continue;
        output.source = css.replace(
          assetPlaceholderRE,
          (_match, referenceId: string, postfix = '') =>
            encodeURI(cssAssetUrl(base, fileName, this.getFileName(referenceId) + postfix)),
        );
      }
    },
  };
};

/**
 * The server-rendered graph's roots (S-C1.4): the module FILES the discovery
 * walk starts from, plus the module SPECIFIERS the generated SSR entry imports
 * for its islands. A specifier resolves through the bundler — the same
 * resolution the entry's own import gets — so a seed can never name a different
 * module than the SSR build bundles.
 */
export interface ServerRenderedSeeds {
  readonly files: readonly string[];
  readonly specifiers: readonly string[];
}

/**
 * The server-rendered style-edge pass (S-C1.4, #1609).
 *
 * The client build's graph contains the islands and only the islands, so a
 * Page, Layout or component that the server renders alone never entered it —
 * and neither did the authored `.css` edge it declares. The build already knows
 * the SERVER-rendered graph's roots (the route/page/layout sources, and the
 * island modules the generated SSR entry imports); this pass walks their static
 * module graph through the bundler's own resolver (`walkModuleGraph`: relative,
 * `#imports`, alias and package export paths alike), asks the compiler for each
 * module's admission facts, and loads every registered edge through
 * `clientStyleAssetPlugin` — the same plugin instance, Vite CSS processing,
 * content address, manifest record and adapters an island's sheet gets, in the
 * same client build. Modules are read, never imported: no server-only
 * JavaScript reaches a client bundle.
 *
 * Generated-island declarations (GH issue #1800) ride the same pass: the island
 * scan records each admitted `styles` list (`island-style-declarations.ts`), and
 * the discovery registers it into the compiler registry before the walk — a
 * declared sheet has no authored `.css` import to discover, and a client-only
 * island is not a server-rendered root at all. The emission half then serves
 * those edges exactly like a walked one: one emission state, one content hash,
 * one client asset manifest record. The sheet's delivery is one per shape: a
 * shadow root's DSD marked link (M09-2e), the light root's document sink, or —
 * for a client-only island — the compiler's module-graph import that this same
 * registry answers with the sheet adapter (2026-11-20).
 */
export function serverRenderedStyleEdgesPlugin(
  seeds: ServerRenderedSeeds,
  emission: Pick<StyleAssetEmission, 'emit'>,
  candidates: ClassCandidateRegistry,
  /**
   * The packages this app ADMITTED (the scanned manifests — explicit and
   * scan-derived alike). The discovery pass uses them for one thing: telling an
   * app that a component package it merely IMPORTS is not delivered. Under the
   * AUTO admission default the scan owns that reporting (it knows the derived
   * set and the manifest-less owners directly), so `admissionMode` 'auto'
   * silences this walk-based report; 'manual' keeps it verbatim.
   */
  admittedPackages: readonly string[] = [],
  /**
   * The module texts this walk read, offered to a provider that extracts
   * candidates from source (alpha15 stage 2B). The walk already reads every
   * module to ask the compiler for its facts, so the map costs no extra read:
   * it is the SAME fact, published for the engine that needs it. Omit it when
   * the selected engine's integration owns its own source detection (Tailwind).
   */
  sources?: Map<string, string>,
  /**
   * The admission mode the scan resolved (`packageIslands`, default 'auto'):
   * 'auto' silences the walk-based unadmitted-package report in favor of the
   * scan's own diagnostics; 'manual' keeps the report.
   */
  admissionMode: 'auto' | 'manual' = 'auto',
  /**
   * The admitted static component tags (alpha15 server lane): the walk's
   * server function component compile routes nested compiled hosts through
   * `__ssr` for exactly this set.
   */
  serverComponentTags: readonly string[] = [],
  /**
   * The client build's authoritative cross-module recipe facts (B5/F5), read
   * lazily at discovery time: the recipe scan is another plugin's `buildStart`
   * and the caller mounts it before this pass, so its holder is populated by
   * then. Absent (or answering `null`) means this host supplied no facts and the
   * generated-element compile keeps the single-module entry (whose refusal for
   * an imported-component reference is the pre-slice behavior; the transform
   * reports it).
   */
  componentModules: () => GeneratedComponentModuleResolver | null = () => null,
): Plugin {
  let admitted = false;
  let edges: Map<string, RegisteredStyleRequest> | undefined;
  /**
   * The Vite build's resolved root, recorded by this plugin's own
   * `configResolved` — the workspace-root search below must start from the
   * build's root, not from the process working directory (a build launched
   * from elsewhere than its root would otherwise bound the workspace wrong).
   */
  let resolvedRoot: string | undefined;
  let serverResolver: ModuleWalkResolver | undefined;
  return {
    name: 'open:server-rendered-style-edges',
    enforce: 'pre',
    apply: 'build',
    configResolved(config) {
      resolvedRoot = config.root;
      serverResolver = undefined;
      const client = config.environments.client?.resolve.extensions;
      const ssr = config.environments.ssr?.resolve.extensions;
      if (
        ssr === undefined ||
        (client?.length === ssr.length &&
          client.every((extension, index) => extension === ssr[index]))
      )
        return;

      // This discovery runs inside the client build but reads the server's
      // source. Reuse Vite's resolver when the environments rank extensions
      // differently, so a client sibling cannot replace a server component.
      const resolve = createIdResolver(config);
      const environment = new BuildEnvironment('ssr', config);
      serverResolver = {
        async resolve(specifier, importer) {
          const id = await resolve(environment, specifier, importer);
          return id === undefined ? null : { id };
        },
      };
    },
    // The DISCOVERY phase runs in buildStart, which is why this plugin is
    // mounted BEFORE every consumer of its facts: the compiler facts it
    // registers — the authored `.css` edges AND the statically admitted class
    // candidates (defect B) — must be complete before the component stylesheet
    // compiles, and that happens in another plugin's buildStart.
    async buildStart() {
      if (admitted) return;
      admitted = true;
      edges = await discoverServerRenderedModules.call(
        this,
        seeds,
        candidates,
        new Set(admittedPackages),
        sources,
        resolvedRoot,
        admissionMode,
        serverComponentTags,
        serverResolver ?? this,
        componentModules,
      );
    },
    // The module-LOADING phase: reaching a sheet's text through Vite's `?inline`
    // CSS module is only possible while the toolchain is loading modules (a
    // build's plugin context has no transform-phase equivalent). The emission
    // runs once, at the first module the graph asks for, from the facts the
    // discovery above registered.
    async load() {
      if (edges === undefined) return null;
      const discovered = edges;
      edges = undefined;
      await emitServerRenderedEdges.call(this, discovered, emission);
      return null;
    },
  };
}

/**
 * The DISCOVERY half: resolve the seeds with the server's extension order, walk
 * their static module graph once, and register every module's compiler facts —
 * the authored `.css` edges and the statically admitted class candidates —
 * into the build's registries. Returns the edge facts the emission half needs.
 */
async function discoverServerRenderedModules(
  this: {
    resolve(
      specifier: string,
      importer?: string,
    ): Promise<{ id: string; external?: boolean | 'absolute' | 'relative' } | null>;
    info(message: string): void;
    warn(message: string): void;
  },
  seeds: ServerRenderedSeeds,
  candidates: ClassCandidateRegistry,
  admittedPackages: ReadonlySet<string>,
  sources?: Map<string, string>,
  /** The Vite build's resolved root (the plugin's `configResolved`); the process working directory only stands in when absent. */
  root?: string,
  /** The admission mode the scan resolved; 'auto' owns the reporting, so the walk stays silent. */
  admissionMode: 'auto' | 'manual' = 'auto',
  /** The admitted static component tags the server function component lane routes through `__ssr`. */
  serverComponentTags: readonly string[] = [],
  resolver: ModuleWalkResolver = this,
  /**
   * The SSR build's authoritative cross-module recipe facts (B5/F5). Lazy
   * because the recipe scan runs in another plugin's `buildStart` AFTER this
   * plugin was constructed but BEFORE this discovery `buildStart` (the caller
   * mounts the scan plugin first, so the getter is populated by the time this
   * pass reads it). `null` means this build supplied no recipe facts: the
   * generated-element compile then keeps the single-module entry, whose refusal
   * for an imported-component reference is the pre-slice behavior (reported by
   * the transform).
   */
  componentModules: () => GeneratedComponentModuleResolver | null = () => null,
): Promise<Map<string, RegisteredStyleRequest>> {
  // The generated-island style declarations (GH issue #1800): the island scan
  // is their ONE producer, and this pass is the ONE consumer that turns a
  // declaration into a registered style edge in the SAME registry every other
  // authored edge rides. They are registered before the walk because the
  // declaration — not the module graph — is the demand fact for this lane: a
  // generated island has no authored `.css` import, and a client-only island is
  // not an SSR entry import at all.
  const declaredEdges = registerDeclaredIslandStyleEdges();
  // The generated-element lane's class candidates (deletion prerequisite P-1,
  // 2026-11-21): a generated island's static class tokens are what its COMPONENT
  // stylesheet compiles utilities from, and only the server function lane and
  // packed artifacts also feed that set — a generated shadow component that the
  // walk did not register here therefore lost its utilities. The island scan's
  // declaration is the ONE site fact (tag + root) this walk needs to compile the
  // module through the lane it actually ships through.
  const generatedSites = new Map(
    islandStyleDeclarations().map((declaration) => [declaration.moduleId, declaration]),
  );
  const roots = [...seeds.files];
  for (const specifier of seeds.specifiers) {
    // The island modules the SSR entry imports, resolved exactly as that
    // import resolves. A specifier the resolver cannot answer is left to the
    // SSR build's own failure: it imports the same specifier.
    let resolved: { id: string; external?: boolean | 'absolute' | 'relative' } | null;
    try {
      resolved = await resolver.resolve(specifier);
    } catch {
      continue;
    }
    if (resolved === null || resolved.external === true) continue;
    roots.push(resolved.id.split('?', 1)[0]!);
  }
  if (roots.length === 0) {
    // Reported through the build's own channel, like every other boundary of
    // this pass: a build with no route, layout or SSR-renderable island module
    // emits no sheet, and saying so is the difference between a diagnosis and
    // a silent no-op. The declared edges are already registered, so the
    // emission half still emits them (a client-only generated island's sheet
    // has no server-rendered root to be walked from).
    if (declaredEdges.size === 0) {
      this.warn(
        'Server-rendered style discovery found no module roots (no route, layout or ' +
          'SSR-renderable island module); no stylesheet edge was emitted.',
      );
    }
    return declaredEdges;
  }
  const effectiveRoot = root ?? process.cwd();
  const workspaceRoot = findBuildWorkspaceRootOrUndefined(effectiveRoot);
  const walk = await walkModuleGraph(resolver, roots);
  if (walk.truncated) {
    this.warn(
      'Server-rendered module discovery stopped at its module bound; some server-only ' +
        'sheets may not be emitted (reported, never silent).',
    );
  }
  /** The compiled ELEMENT modules the walk reached, package ones included. */
  const elementFiles: string[] = [];
  for (const file of walk.files) {
    let source: string;
    try {
      source = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    // The text this walk just read is published for a provider that extracts
    // candidates from source. Absence stays authoritative: a module that left
    // the graph drops its entry, so an edited or deleted file cannot leave
    // stale tokens in the next compile.
    sources?.set(file, source);
    // The generated-element lane: an island module the scan declared carries the
    // function component + policy sidecar, so its class candidates are a SHADOW
    // fact exactly when the declared root is a shadow root. Registered here (and
    // not by the server function path below, which would call the same module a
    // light page) because the declaration is the authoritative site fact.
    // A PAGE-LOCAL generated component (P-2) has no island declaration: its
    // identity is the sidecar's own `tag`, and its scope is the sidecar's `root`.
    // Reading it here is what puts such a component's utilities in the shared
    // component sheet — measured on `router-ui-dogfood`'s TSX-only Tailwind probe,
    // whose shadow tree was unstyled until this branch registered it.
    const declared = generatedSites.get(file) ?? pageLocalGeneratedSite(source);
    const generatedSite = declared;
    if (generatedSite !== undefined) {
      // The compiler's stable module id for this module. The registration KEY
      // below and the cross-module resolver's IMPORTER key must be this same
      // identity: the transform normalizes with the same anchors, and the recipe
      // graph table is keyed by `stableModuleId`. The walk's id is absolute, so
      // compiling with it asked the resolver for a key the graph can never hold
      // (B5r/F1: the composing island stayed unresolved and its class tokens
      // never reached the sheet).
      const compilerModuleId = stableModuleId(file, effectiveRoot, workspaceRoot);
      let generated: ReturnType<typeof compileGeneratedElementIfAdmitted> = null;
      try {
        // B5/F5: a generated island that composes an IMPORTED component is
        // refused by the single-module entry (no host fact). The SSR build has
        // the authoritative recipe facts (the scan plugin's `buildStart` runs
        // before this discovery), so the module takes the same cross-module
        // entry the transform will compile it through and its class tokens reach
        // the component sheet; without facts the single-module compile keeps the
        // pre-slice behavior and its refusal is the transform's to report.
        const recipeFacts = componentModules();
        generated =
          recipeFacts === null
            ? compileGeneratedElementIfAdmitted(source, file, {
                site: { tag: generatedSite.tagName },
              })
            : compileGeneratedElementCrossModuleIfAdmitted(source, compilerModuleId, {
                site: { tag: generatedSite.tagName },
                componentModules: recipeFacts,
              });
      } catch {
        // The authoritative transform reports the authored diagnostic.
        continue;
      }
      if (generated !== null) {
        // KEY = `compilerModuleId` (see above). The P-1b lookup normalizes the
        // island declaration's absolute path through the SAME function, so the
        // two spellings converge on one key; registering the raw absolute path
        // registered a fact no lookup could find (measured: 15 tokens in the
        // registry, 0 for the declaration's module).
        candidates.register(compilerModuleId, generated.classCandidates, {
          shadow: generatedSite.root === 'shadow',
        });
        elementFiles.push(file);
        continue;
      }
      // Falling through — never `continue` — because a declaration the lane
      // DECLINED (a default export that is not a JSX-returning function, a
      // non-TSX id) still leaves the module to the server function lane and the
      // artifact read below, which register their own facts.
    }
    // The server function component lane (alpha15): a route module carrying
    // an exported JSX-returning function compiles into `__h`/`__t`/`__ssr`
    // constructors. Its class candidates are LIGHT facts (no element class,
    // no shadow root), and its style EDGES are honestly skipped — a function
    // page owns no element class to hang the DSD `<link>` on, and a
    // registered edge with no consumer would emit an orphan CSS asset.
    const moduleId = stableModuleId(file, effectiveRoot, workspaceRoot);
    const resolveModule = await prepareServerComponentImports(source, moduleId, (specifier) =>
      resolveViteServerComponentSource(specifier, (target) => resolver.resolve(target, file)),
    );
    const serverCompiled = compileServerComponentIfAdmitted(source, moduleId, {
      ...(resolveModule === undefined ? {} : { resolveModule }),
      compiledTags: serverComponentTags,
    });
    if (serverCompiled !== null) {
      candidates.register(file, serverCompiled.classCandidates ?? [], { shadow: false });
      continue;
    }
    // A SHIPPED (already compiled) module — a package consumed from node_modules
    // — has no authored grammar left to compile, but its `.css` edges are the
    // same edges: recovered through the same read the build-time transform uses
    // and registered through the same writer.
    const artifact = readCompiledArtifactStyles(source, file);
    if (artifact === undefined) {
      // Not a compiled artifact either: the module carries no class candidates,
      // and registering that absence keeps a deleted class from surviving an
      // edit (defect C).
      registerArtifactCandidates(source, file, candidates);
      // A GENERATED element module is a component module too, but it reaches
      // neither branch above: it declares no `@element` decorator (the class is
      // compiler-emitted) and an uncompiled package ships the authored `.tsx`.
      // Its admission identity is the island policy sidecar, and the manual-mode
      // report below must count it — otherwise a generated package the app
      // imports without admitting it is silently undelivered, which is exactly
      // the failure that report exists to name.
      if (moduleDeclaresGeneratedElement(source, file)) elementFiles.push(file);
      continue;
    }
    registerStyleEdges(file, artifact.requests, artifact.scopeTag);
    registerArtifactCandidates(source, file, candidates);
    elementFiles.push(file);
  }
  reportUnadmittedComponentPackages.call(
    this,
    elementFiles,
    admittedPackages,
    effectiveRoot,
    admissionMode,
  );
  // The registered request objects themselves — never a re-derived key. The
  // previous form rebuilt each edge's graph id and decoded it back through
  // `getStyleRequest`, a round-trip that does not hold for every registry key
  // (11 starter sheets failed it: `NO REQUEST`), so their assets were never
  // emitted and the SSR phase failed closed. The registry already gave us the
  // requests; use them, keyed by their canonical module id. The generated-island
  // declarations are part of the same set: one emission state, one hash, one
  // manifest.
  const edges = new Map<string, RegisteredStyleRequest>(declaredEdges);
  for (const file of walk.files) {
    for (const request of styleRequestsForImporter(file)) {
      edges.set(request.moduleId, request);
    }
  }
  this.info(
    `Server-rendered discovery walked ${walk.files.length} module(s) and declared ${edges.size} ` +
      'stylesheet edge(s) for emission',
  );
  return edges;
}

/**
 * Register every generated-island style declaration (GH issue #1800) into the
 * compiler's style-edge registry, and return the registered requests so the
 * emission half serves them through the build's ONE emission state.
 *
 * Resolution is the compiler's ONE key derivation: the specifier is joined
 * against the island module's directory by `styleRequestModuleId`. A LIGHT-root
 * island's tag rides as the scope tag, so the emitted asset is the same native
 * `@scope (<tag>)` projection a light-root component's authored sheet gets; a
 * SHADOW-root island's edge carries NO scope tag (the shadow boundary is the
 * isolation), which is the registry's existing shadow-root edge shape — the
 * authored bytes ship verbatim and are declared inside the DSD template
 * (M09-2e / #1803). The island scan already validated the specifier shape, the
 * lane and the root; this pass adds no second validation and no second style
 * pipeline.
 */
function registerDeclaredIslandStyleEdges(): Map<string, RegisteredStyleRequest> {
  const edges = new Map<string, RegisteredStyleRequest>();
  for (const declaration of islandStyleDeclarations()) {
    registerStyleEdges(
      declaration.moduleId,
      declaration.specifiers,
      islandStyleScopeTag(declaration),
    );
    for (const request of styleRequestsForImporter(declaration.moduleId)) {
      edges.set(request.moduleId, request);
    }
  }
  return edges;
}

/**
 * Tell the app that a component package it merely IMPORTS is not admitted.
 *
 * `packageIslands` is the admission channel: it is what makes a package's
 * declarations (SSR/DSD delivery, the style link, the declared Tailwind
 * requirement) part of the build. An ordinary import still reaches the
 * package's modules — the resolver walk finds them and emits their authored
 * sheets — but nothing renders them as components, so the app gets an unknown
 * element, no DSD, no stylesheet link, and (at best) an orphan CSS asset. The two
 * deliveries are not the same, and this is the boundary that says so out loud.
 *
 * A warning, never a failure: importing a package module is legal in its own
 * right (a shared helper, a type, an application that styles the raw tag), and
 * only the app can know which it meant. Under AUTO admission the scan owns the
 * reporting (a derived package is admitted, a manifest-less one is reported
 * there), so the walk keeps its mouth shut — this report is the manual-mode
 * boundary.
 */
/**
 * Whether this module declares a GENERATED element: it carries the island
 * policy sidecar the generated-element lane reads. The predicate is the
 * compiler's own module-semantics fact, so every consumer (this walk, the auto
 * admission derivation, the island scan) sees ONE definition of "component
 * module" instead of re-deriving it from a decorator spelling.
 */
function moduleDeclaresGeneratedElement(source: string, file: string): boolean {
  try {
    return analyzeModuleSemantics(source, file, {
      vocabulary: ROUTER_MODULE_VOCABULARY,
    }).hasGeneratedElementSidecar;
  } catch {
    // An unparseable module is not evidence of a component; the compiler lane
    // owns that refusal and reports it with its own code.
    return false;
  }
}

function reportUnadmittedComponentPackages(
  this: { warn(message: string): void; info(message: string): void },
  elementFiles: readonly string[],
  admittedPackages: ReadonlySet<string>,
  root: string,
  mode: 'auto' | 'manual',
): void {
  if (mode === 'auto') return;
  const appPackageName = packageNameAt(root);
  const offenders = new Set<string>();
  for (const file of elementFiles) {
    const packageName = owningPackageName(file);
    // The application's OWN component: the nearest package.json is the app's
    // own manifest. This is a PACKAGE-IDENTITY test, never a path test — a
    // dependency installed under `node_modules/` inside the project root is a
    // package like any other (the ordinary `npm install` layout, the pnpm
    // store layout, and a workspace link all resolve to the dependency's own
    // name). An app manifest with no `name` cannot make the identification, so
    // the path test is the conservative fallback there.
    if (appPackageName === undefined) {
      const rootPrefix = root.endsWith('/') ? root : `${root}/`;
      if (file.startsWith(rootPrefix)) continue;
    } else if (packageName === undefined || packageName === appPackageName) {
      continue;
    }
    if (packageName === undefined || admittedPackages.has(packageName)) continue;
    offenders.add(packageName);
  }
  for (const packageName of [...offenders].sort()) {
    this.warn(
      `The component package "${packageName}" is imported by this app but not admitted: its ` +
        'components render as unknown elements (no declarative shadow root, no stylesheet link), ' +
        `and any Tailwind requirement it declares is not compiled. Add "${packageName}" to ` +
        '`packageIslands` in openelement.config.ts to admit its declarations.',
    );
  }
}

/**
 * The EMISSION half: emit every discovered edge through the build's ONE
 * emission state. It needs the module-loading phase (a `?inline` load per
 * sheet), which is why it is the pass's `load` hook and not part of discovery.
 * Never by awaiting the virtual module's own `load` hook, which nests one load
 * inside another (the cycle that left packed sheets unemitted) — the await
 * happens inside this hook, so the work is owned by the build rather than
 * detached from it.
 */
async function emitServerRenderedEdges(
  this: { load(options: { id: string }): Promise<unknown> },
  edges: Map<string, RegisteredStyleRequest>,
  emission: Pick<StyleAssetEmission, 'emit'>,
): Promise<void> {
  for (const request of edges.values()) {
    await emission.emit(this as unknown as StyleAssetEmitContext, request);
  }
}

/**
 * Emit one registered edge's asset through the build's ONE emission state.
 *
 * Mechanical extraction of what the virtual style module's `load` hook always
 * did: process the sheet through Vite's CSS pipeline, derive the canonical
 * identity, compute the content-addressed file name, deduplicate, emit through
 * the same owner and record it in the same styles map. Two callers share it —
 * the graph path and the server-rendered discovery pass — so there is still one
 * emitter, one hash, one dedup map and one manifest.
 */
/**
 * The site fact a PAGE-LOCAL generated component declares, or undefined when the
 * module is not one.
 *
 * A page-local component is neither an island (no islands-dir path) nor a route
 * (its host is a nested tag), so its sidecar is its whole identity. ONE reader
 * answers it (component-declaration.ts), so this walk cannot disagree with the
 * scans that admit the same module.
 */
function pageLocalGeneratedSite(
  source: string,
): { tagName: string; root: 'light' | 'shadow' | 'closed' } | undefined {
  const reading = readComponentDeclaration(source);
  if (reading.kind !== 'declared' || reading.declaration.tag === undefined) return undefined;
  return { tagName: reading.declaration.tag, root: reading.declaration.root ?? 'light' };
}

async function emitStyleAsset(
  context: StyleAssetEmitContext,
  request: RegisteredStyleRequest,
  records: Map<string, StyleAssetRecord>,
  emitted: Map<string, string>,
): Promise<{ css: string; fileName: string; referenceId: string }> {
  const css = await readEdgeCss(context, request);
  const hash = styleAssetHash(css);
  const fileName = styleAssetFileName(css);
  records.set(request.moduleId, { fileName, hash });
  let referenceId = emitted.get(fileName);
  if (referenceId === undefined) {
    referenceId = context.emitFile({ type: 'asset', fileName, source: css });
    emitted.set(fileName, referenceId);
  }
  return { css, fileName, referenceId };
}

/** Whether `candidate` lives inside `root` (the project whose sheets this build owns). */
function withinRoot(candidate: string, root: string): boolean {
  const base = root.endsWith('/') ? root : `${root}/`;
  return candidate === root || candidate.startsWith(base);
}

/** Vite's asset reference placeholder, as its CSS text carries it. */
const ASSET_PLACEHOLDER_PREFIX = '__VITE_ASSET__';
const assetPlaceholderRE = /__VITE_ASSET__([\w$]+)__(?:\$_(.*?)__)?/g;

/**
 * The URL a CSS asset gives a file the build emitted, following Vite's own CSS
 * rule: a base-absolute URL under an absolute base (the client build's
 * `/client/`), and a path relative to the CSS asset when the base is relative.
 *
 * Shared with the Tailwind component sheet's `url()` rebase (tailwind.ts): a
 * sheet emitted outside Vite's CSS graph still addresses the files that graph
 * emitted, and the URL rule has exactly one spelling for both emitters.
 */
export function cssAssetUrl(base: string, cssFileName: string, emittedFileName: string): string {
  if (base === '' || base === './') {
    const relative = posixRelative(posixDirname(cssFileName), emittedFileName);
    return relative.startsWith('.') ? relative : `./${relative}`;
  }
  return `${base.endsWith('/') ? base : `${base}/`}${emittedFileName}`;
}

/**
 * The SSR-build plugin: serves the server half of the protocol. The sheet
 * adapter embeds the authored file's bytes — the same bytes the client build
 * emitted content-hashed — so the DSD `<style data-oe-static-styles>` text
 * and the client sheet cannot drift: one file, one fact (P6).
 * `StyleSheet` is element's cross-realm constructor: the SSR shim parses the
 * rules the serializer reads back through `cssRules` (collectStaticStyleCss),
 * exactly the legacy path's text channel.
 */
export function serverStyleAssetPlugin(options?: {
  /**
   * The client build's emitted sheet files, keyed by registry key (the sheet
   * file's resolved path). When an edge's asset was emitted, the server shim
   * carries its URL instead of the sheet text (S5-C): the DSD template then
   * declares the authored stylesheet as an external `<link>`, exactly like the
   * generated utility sheet — one delivery for one resource, no framework CSS
   * text in the SSR markup.
   */
  files?: ReadonlyMap<string, string>;
  /** The build's normalized public base, used to join the emitted file name. */
  base?: string;
}): Plugin {
  return {
    name: 'open:style-assets-ssr',
    enforce: 'pre',
    // The generated-island style DECLARATIONS must be registered in this build
    // too: a package island that a client graph never imported (an `ssr: false`
    // island is not an SSR entry import) still declares sheets, and the client
    // build's discovery pass is not this build. Registering here makes the SSR
    // half read the SAME registry the client half wrote, so an island module
    // that imports its own declared sheet resolves to the URL-only adapter
    // instead of falling through to Vite's CSS plugin (which has no default
    // export and fails the build).
    buildStart() {
      registerDeclaredIslandStyleEdges();
    },
    resolveId: styleEdgeResolveId,
    async load(id) {
      const registryKey = styleAssetRegistryKey(id);
      if (registryKey === undefined) return null;
      const request = getStyleRequest(registryKey);
      if (!request) {
        throw buildError(
          ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED,
          `Resolved style module ${id} carries no registry entry — the edge ` +
            'disappeared between resolution and load',
        );
      }
      const emitted = options?.files?.get(registryKey);
      if (emitted !== undefined) {
        const href = `${options?.base ?? '/'}client/${emitted}`;
        return urlOnlySheetAdapterModule(href, [
          '// Server half of the style edge protocol: the sheet is declared as the',
          "// client build's emitted asset — one resource, one delivery — so the DSD",
          '// template carries a parser-visible `<link>` and never inlines the CSS.',
        ]);
      }
      // A registered FILE edge with no emitted asset (S-C1.4, #1609). Every
      // URL-addressable sheet the client build can reach is emitted, so this is
      // either a sheet that build could not process or a defect of discovery.
      // It is never answered by inlining an in-root component's CSS: the render
      // fails closed with a stable, actionable diagnostic.
      if (withinRoot(request.file, this.environment.config.root)) {
        throw buildError(
          ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED,
          `The server-rendered style edge ${request.file} has no emitted asset: the client ` +
            'build must emit every URL-addressable authored sheet (island or server-only) ' +
            'before the SSR build declares it. Discovery walks the server-rendered sources ' +
            'through the bundler resolver, so an in-root sheet reported here is a defect of ' +
            'that walk or of the module itself — never a reason to inline CSS.',
        );
      }
      // Out-of-root (package) sheets that never entered a client graph are the
      // one remaining class this build cannot emit: reported, never silent.
      this.warn(
        `Style sheet ${request.file} is outside the project root and no client build emitted ` +
          'it (a package component no client graph contains); its authored text is inlined for ' +
          'this render. Give the owning package a client entry (packageIslands) to externalize it.',
      );
      const text = await readAuthoredEdgeCss(request);
      return [
        '// <generated by open:style-assets — SSR style sheet adapter; do not edit>',
        '// Server half of the style edge protocol: the sheet text is the .css bytes',
        "// this build emits — the authored file's own bytes for a shadow root, its",
        '// build-time `@scope` projection for a light root — so the server-rendered',
        '// style text and the adopted client sheet cannot drift.',
        "import { StyleSheet } from '@openelement/element';",
        `const sheet = new StyleSheet();`,
        `sheet.replaceSync(${JSON.stringify(text)});`,
        'export default sheet;',
        '',
      ].join('\n');
    },
  };
}

/**
 * The dev plugin: the same fail-closed intercept, serving the SAME facts the
 * builds serve — from a real resource instead of from the module (S-C1.3).
 *
 * Every authored edge becomes one `text/css` endpoint on the dev server
 * (`{@linkcode devAuthoredStyleUrl}`). The bytes it answers are Vite's own
 * processing of the authored file (`?inline`: the project's PostCSS chain,
 * `@import` dependencies resolved, `url()` rewritten to dev URLs) with the
 * S-C1.2 scope transform applied when the edge is a light root — one pipeline,
 * two delivery modes, no separate dev CSS compiler.
 *
 * The two halves then follow the existing protocol:
 *
 *   - the client half gets an adapter carrying the resource URL and nothing
 *     else (`{@linkcode devSheetAdapterModule}`): `fetch()` + `replace()` into
 *     one realm-held, per-edge sheet object, flagged live so a root adopts the
 *     copy an HMR edit re-fills;
 *   - the server half gets the URL-only shim, so the DSD template and the
 *     document head declare the resource as a parser-visible `<link>` and no
 *     authored CSS text is generated into the markup — the same delivery shape
 *     production uses.
 *
 * Failures are explicit: an unknown resource id answers 404, an edge whose
 * bytes cannot be produced answers 500, and the adapter's rejected `fetch`
 * surfaces through the element runtime's `OE_STYLES_SHEET_LOAD_FAILED` report.
 * There is no fallback that inlines the CSS.
 */
/**
 * Dev-only index: resource digest → the style edge's registry key.
 *
 * The endpoint needs the mapping the URL cannot carry. It is filled by the
 * adapter module's own `load()` AND by the generated-island declarations
 * (`devAuthoredIslandStyleUrls`), because a declared shadow sheet has no
 * authored `.css` import whose adapter would register it — the DSD template
 * declares the URL directly. Module-scoped on purpose: the server half and the
 * entry's virtual module are different plugin instances of the same dev server.
 */
const devAuthoredResourceEdges = new Map<string, string>();

/**
 * The registry KEYS of one generated island's declared sheets — the ONE
 * derivation of a declared edge's identity on the dev channel (F16).
 *
 * Registers the edges in the SAME compiler registry the build's edge readers
 * use. The load-bearing reason this is a shared helper: a declared `<link>`'s
 * URL ({@linkcode devAuthoredIslandStyleUrls}) and the live sheet's graph id
 * ({@linkcode devAuthoredIslandStyleGraphIds}) are two delivery forms of ONE
 * edge, so they must be the same key loop. Deriving the key twice was how an
 * href and an adapter module could name different edges.
 */
export function devAuthoredIslandStyleKeys(declaration: IslandStyleDeclaration): readonly string[] {
  registerStyleEdges(
    declaration.moduleId,
    declaration.specifiers,
    islandStyleScopeTag(declaration),
  );
  // Join by the registry KEY the registration above used, not by importer
  // attribution: a shadow sheet shared with a class island's authored import
  // carries one registry entry (keyed by the sheet file) under whichever
  // importer registered last, so the per-importer request list would drop
  // the shared sheet from this island's declared dev links.
  return declaration.specifiers.map((specifier) =>
    styleRequestModuleId(declaration.moduleId, specifier, islandStyleScopeTag(declaration)),
  );
}

/**
 * The dev URLs of one generated island's declared sheets, recorded in the
 * digest index the dev endpoint reads, so a shadow island's DSD `<link>`
 * resolves in dev exactly as it does in a build.
 */
export function devAuthoredIslandStyleUrls(
  base: string,
  declaration: IslandStyleDeclaration,
): readonly string[] {
  return devAuthoredIslandStyleKeys(declaration).map((key) => {
    devAuthoredResourceEdges.set(devStyleDigest(key), key);
    return devAuthoredStyleUrl(base, key);
  });
}

/**
 * The dev graph ids of one generated island's declared sheets (F16): the
 * adapter modules the dev client entry imports to hold each edge's LIVE sheet
 * object (the one an HMR edit re-fills). Same key loop as the URLs above, so
 * the live sheet and the declarative `<link>` can never disagree about which
 * edge they deliver.
 */
export function devAuthoredIslandStyleGraphIds(
  declaration: IslandStyleDeclaration,
): readonly string[] {
  return devAuthoredIslandStyleKeys(declaration).map(styleAssetGraphId);
}

export function devStyleAssetPlugin(): Plugin {
  /** Resource digest → the edge's registry key (the middleware's index). */
  const resourceEdges = devAuthoredResourceEdges;
  let base = '/';
  return {
    name: 'open:style-assets-dev',
    apply: 'serve',
    enforce: 'pre',
    configResolved(config) {
      base = config.base ?? '/';
    },
    // A style-asset GRAPH id (`\0oe-style-asset:<b64>.js`) is resolved to itself
    // so the `load` below can answer it — the same arm the client build's plugin
    // carries. Dev is a DIFFERENT plugin instance and had only the `.css`-edge
    // arm: the generated dev entry imports the live sheet's graph id directly
    // (the F16 dev live-sheet channel), and without this arm that import is an
    // unresolvable bare specifier. The id is a module-graph id in BOTH halves,
    // so the answer belongs in the dev plugin's resolve/load hooks — not in a
    // dev-server middleware.
    resolveId(source: string, importer?: string) {
      if (styleAssetRegistryKey(source) !== undefined) return source;
      return styleEdgeResolveId.call(this, source, importer);
    },
    load(id) {
      const registryKey = styleAssetRegistryKey(id);
      if (registryKey === undefined) return null;
      const request = getStyleRequest(registryKey);
      if (!request) {
        throw buildError(
          ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED,
          `Resolved style module ${id} carries no registry entry — the edge ` +
            'disappeared between resolution and load',
        );
      }
      const url = devAuthoredStyleUrl(base, registryKey);
      const digest = devStyleDigest(registryKey);
      // The index is written by both halves: the server half registers it
      // while rendering (before any client can request the URL the markup
      // declares), the client half on the adapter's own load.
      resourceEdges.set(digest, registryKey);
      const environmentName = (this as { environment?: { name?: string } }).environment?.name;
      if (environmentName !== 'client') {
        return urlOnlySheetAdapterModule(url, [
          '// Server half of the dev style edge protocol: the sheet is declared by',
          '// the dev resource endpoint this URL names, so the DSD template and the',
          '// document head carry a parser-visible `<link>` and no inline CSS.',
        ]);
      }
      return devSheetAdapterModule({ url, identity: digest });
    },
    configureServer(server: ViteDevServer) {
      // The resource's own endpoint. Registered before Vite's internal
      // middlewares, so neither the module graph nor Vite's CSS plugin ever
      // sees this URL — the response is a stylesheet, never a module and never
      // a style-injecting script.
      server.middlewares.use(async (request, response, next) => {
        const path = (request.url ?? '').split('?', 1)[0];
        if (path === undefined) {
          next();
          return;
        }
        const digest = devAuthoredStyleDigestOfPath(path);
        if (digest === undefined) {
          next();
          return;
        }
        const registryKey = resourceEdges.get(digest);
        const edge = registryKey === undefined ? undefined : getStyleRequest(registryKey);
        if (edge === undefined) {
          response.statusCode = 404;
          response.setHeader('Content-Type', 'text/plain; charset=utf-8');
          response.end(
            '[openElement] unknown dev style resource — every authored edge is ' +
              'registered by the compiled-element transform before its resource is requested',
          );
          return;
        }
        try {
          const inline = await server.environments.client.transformRequest(`${edge.file}?inline`);
          if (inline === null) {
            throw buildError(
              ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED,
              `Vite produced no ?inline CSS module for the style edge's sheet ${edge.file}`,
            );
          }
          const css = processedEdgeCss(edge, inline.code);
          response.statusCode = 200;
          response.setHeader('Content-Type', 'text/css; charset=utf-8');
          // The endpoint owns its response and the sheet is the live copy an
          // edit re-fills: the browser must never serve a stale sheet.
          response.setHeader('Cache-Control', 'no-store');
          response.end(css);
        } catch (error) {
          response.statusCode = 500;
          response.setHeader('Content-Type', 'text/plain; charset=utf-8');
          response.end(
            `[openElement] dev style resource failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      });
    },
  };
}

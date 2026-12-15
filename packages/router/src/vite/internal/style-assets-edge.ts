// Module split (ADR-0189): this module owns the SHEET EDGE and its emission — resolving a tracked `.css` import to its graph id, reading the sheet's serving bytes through Vite's CSS pipeline, applying the one scope decision and emitting the content-addressed asset; the client-build plugin and the shared emitter live here. The boundary is that it owns one edge's text-to-asset lifecycle; discovery and the SSR/dev halves consume it.
/**
 * style-assets — the authored sheet edge and its emission.
 *
 * Extracted from `style-assets.ts` (1421 lines) by the Alpha18 size pass:
 * the style-edge protocol is unchanged, only its module boundary moved. See
 * that entry module for the full contract.
 */
import { buildStyles, type BuildStyleState } from './build-styles.ts';
import {
  cleanImporterId,
  styleRequestModuleId,
  type RegisteredStyleRequest,
} from './style-requests.ts';
import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';
import { dirname as posixDirname, relative as posixRelative } from 'pathe';
import { buildError, ClientBuildErrorCode } from '../../internal/error-codes.ts';
import { scopeLightRootCss } from './light-css-scope.ts';
import {
  fetchSheetAdapterModule,
  inlineCssModuleText,
  styleAssetFileName,
  styleAssetGraphId,
  styleAssetHash,
  styleAssetRegistryKey,
  type StyleAssetRecord,
} from './style-assets-identity.ts';

/**
 * The intercept's resolve half, shared by every channel (client build, SSR
 * build, dev). A relative `.css` import from a tracked module answers with
 * the edge's graph id; anything else passes through untouched. Fail closed:
 * a tracked importer whose `.css` edge carries no registry entry is a defect
 * (the island declarations supply every edge), and an importer-less `.css` source is never an authored module edge.
 */
export function styleEdgeResolveId(
  { importers, requests }: Pick<BuildStyleState, 'importers' | 'requests'>,
  source: string,
  importer?: string,
): string | null {
  if (!source.endsWith('.css') || !importer) return null;
  const importerId = cleanImporterId(importer);
  if (!importers.has(importerId)) return null;
  const registryKey = styleRequestModuleId(importerId, source, importers.get(importerId));
  if (!requests.has(registryKey)) {
    throw buildError(
      ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED,
      `Style edge "${source}" from ${importer} carries no registry entry — the ` +
        'island declaration registers every `.css` edge it admits, so a tracked ' +
        'importer with an unregistered edge is a defect. The intercept never re-inlines',
    );
  }
  return styleAssetGraphId(registryKey);
}

/** A resolved graph ID must still have a request in the same build or dev session. */
export function loadStyleRequest(
  styles: BuildStyleState,
  id: string,
): RegisteredStyleRequest | null {
  const registryKey = styleAssetRegistryKey(id);
  if (registryKey === undefined) return null;
  const request = styles.requests.get(registryKey);
  if (!request) {
    throw buildError(
      ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED,
      `Resolved style module ${id} carries no registry entry — the edge ` +
        'disappeared between resolution and load',
    );
  }
  return request;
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
export async function readAuthoredEdgeCss(request: RegisteredStyleRequest): Promise<string> {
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
export function processedEdgeCss(request: RegisteredStyleRequest, inlineCode: string): string {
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
  styleContext: object,
  records: Map<string, StyleAssetRecord>,
) => Plugin & Pick<StyleAssetEmission, 'emit'> = (styleContext, records) => {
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
      return styleEdgeResolveId(buildStyles(styleContext), source, importer);
    },
    async load(id) {
      const request = loadStyleRequest(buildStyles(styleContext), id);
      if (!request) return null;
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
export function withinRoot(candidate: string, root: string): boolean {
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

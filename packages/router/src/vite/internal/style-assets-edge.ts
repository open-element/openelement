/**
 * style-assets — the authored sheet edge and its emission.
 */
import { buildStyles, type BuildStyleState } from './build-styles.ts';
import {
  cleanImporterId,
  styleRequestModuleId,
  type RegisteredStyleRequest,
} from './style-requests.ts';
import type { Plugin, ResolvedConfig } from 'vite';
import { dirname as posixDirname, relative as posixRelative, resolve } from 'pathe';
import { buildError, ClientBuildErrorCode } from '../../internal/error-codes.ts';
import { scopeLightRootCss } from './light-css-scope.ts';
import {
  fetchSheetAdapterModule,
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

export function scopeEdgeCss(request: RegisteredStyleRequest, authored: string): string {
  return request.scopeTag === undefined ? authored : scopeLightRootCss(request.scopeTag, authored);
}

interface SheetContext {
  emitFile(file: { type: 'asset'; fileName: string; source: string | Uint8Array }): string;
}

export interface StyleAssetEmission {
  emit(context: SheetContext, requests: Iterable<RegisteredStyleRequest>): Promise<void>;
}

/**
 * Compile the discovered sheets together, outside the document CSS graph.
 * Only finished Vite assets cross this boundary. Hash after URL rewriting and
 * scoping so the stylesheet name describes exactly the bytes the browser gets.
 *
 * `createCompilePlugins` supplies fresh instances of the selected style
 * engine's CSS transform plugins for each nested build (Tailwind's official
 * peer today). The authored sheet is an independent entry, not part of the
 * document CSS graph, so it needs the engine's transforms mounted here as
 * well as in the outer build; sharing the outer instances would mix the two
 * builds' resolved config and per-environment state.
 */
export function clientStyleAssetPlugin(
  styleContext: object,
  records: Map<string, StyleAssetRecord>,
  createCompilePlugins?: () => readonly Plugin[] | Promise<readonly Plugin[]>,
): Plugin & StyleAssetEmission {
  const emitted = new Map<string, string>();
  const compiled = new Map<string, Promise<Map<string, string>>>();
  let config: ResolvedConfig;

  async function compile(context: SheetContext, input: string[]) {
    const { build } = await import('vite');
    const compilePlugins = createCompilePlugins ? await createCompilePlugins() : [];
    const result = await build({
      configFile: false,
      root: config.root,
      base: config.base,
      publicDir: false,
      logLevel: 'warn',
      css: config.css,
      plugins: [...compilePlugins],
      resolve: {
        alias: config.resolve.alias,
        conditions: config.resolve.conditions,
        // Match each source path to its registered edge, including linked packages.
        preserveSymlinks: true,
      },
      build: { write: false, assetsInlineLimit: 0, rolldownOptions: { input } },
    });
    if (!('output' in result)) throw new Error('Expected one CSS build output');
    const sheets = new Map<string, string>();
    for (const asset of result.output) {
      if (asset.type !== 'asset') continue;
      if (asset.fileName.endsWith('.css')) {
        const text =
          typeof asset.source === 'string'
            ? asset.source
            : Buffer.from(asset.source).toString('utf8');
        for (const name of asset.originalFileNames) sheets.set(resolve(config.root, name), text);
      } else if (!emitted.has(asset.fileName)) {
        emitted.set(
          asset.fileName,
          context.emitFile({ type: 'asset', fileName: asset.fileName, source: asset.source }),
        );
      }
    }
    return sheets;
  }

  async function emit(context: SheetContext, requests: Iterable<RegisteredStyleRequest>) {
    const edges = [...requests].filter((request) => !records.has(request.moduleId));
    const files = [...new Set(edges.map((edge) => edge.file))].filter(
      (file) => !compiled.has(file),
    );
    if (files.length) {
      const batch = compile(context, files);
      for (const file of files) compiled.set(file, batch);
    }
    await Promise.all(
      edges.map(async (request) => {
        const text = (await compiled.get(request.file))?.get(request.file);
        if (text === undefined) {
          throw buildError(
            ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED,
            `Missing compiled stylesheet: ${request.file}`,
          );
        }
        const css = scopeEdgeCss(request, text);
        const fileName = styleAssetFileName(css);
        records.set(request.moduleId, { fileName, hash: styleAssetHash(css) });
        if (!emitted.has(fileName))
          emitted.set(fileName, context.emitFile({ type: 'asset', fileName, source: css }));
      }),
    );
  }

  return {
    name: 'open:style-assets',
    enforce: 'pre',
    configResolved(resolved) {
      config = resolved;
    },
    resolveId(source, importer) {
      if (styleAssetRegistryKey(source) !== undefined) return source;
      return styleEdgeResolveId(buildStyles(styleContext), source, importer);
    },
    async load(id) {
      const request = loadStyleRequest(buildStyles(styleContext), id);
      if (!request) return null;
      await emit(this, [request]);
      return fetchSheetAdapterModule(emitted.get(records.get(request.moduleId)!.fileName)!);
    },
    emit,
  };
}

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

/**
 * style-assets — the SSR-build server-half plugin.
 */
import type { Plugin } from 'vite';
import { buildStyles } from './build-styles.ts';
import { buildError, ClientBuildErrorCode } from '../../internal/error-codes.ts';
import { registerDeclaredIslandStyleEdges } from './style-declared-edges.ts';
import { loadStyleRequest, styleEdgeResolveId } from './style-assets-edge.ts';
import { urlOnlySheetAdapterModule } from './style-assets-identity.ts';

/** SSR must reference an asset already published by the client build. */
export function serverStyleAssetPlugin(
  styleContext: object,
  options?: {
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
  },
): Plugin {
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
      registerDeclaredIslandStyleEdges(styleContext);
    },
    resolveId(source, importer) {
      return styleEdgeResolveId(buildStyles(styleContext), source, importer);
    },
    load(id) {
      const request = loadStyleRequest(buildStyles(styleContext), id);
      if (!request) return null;
      const emitted = options?.files?.get(request.moduleId);
      if (emitted !== undefined) {
        const href = `${options?.base ?? '/'}client/${emitted}`;
        return urlOnlySheetAdapterModule(href, [
          '// Server half of the style edge protocol: the sheet is declared as the',
          "// client build's emitted asset — one resource, one delivery — so the DSD",
          '// template carries a parser-visible `<link>` and never inlines the CSS.',
        ]);
      }
      throw buildError(
        ClientBuildErrorCode.STYLE_ASSET_UNREGISTERED,
        `The server-rendered style edge ${request.file} has no emitted asset. ` +
          'Check that the component and its stylesheet are registered in the client build. ' +
          'For package components, check packageIslands and the installed manifest.',
      );
    },
  };
}

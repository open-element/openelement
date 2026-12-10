// Module split (ADR-0189): this module owns the SSR BUILD's half of the style asset channel — the server plugin that turns a registered edge into the URL-only sheet shim (or the authored-text shim when no client asset exists), keeping Vite out of the SSR build. The boundary is that it serves the server half; the client emission and the discovery walk are their own modules.
/**
 * style-assets — the SSR-build server-half plugin.
 *
 * Extracted from `style-assets.ts` (1421 lines) by the Alpha18 size pass:
 * the style-edge protocol is unchanged, only its module boundary moved. See
 * that entry module for the full contract.
 */
import type { Plugin } from 'vite';
import { buildStyles } from './build-styles.ts';
import { buildError, ClientBuildErrorCode } from '../../internal/error-codes.ts';
import { registerDeclaredIslandStyleEdges } from './style-declared-edges.ts';
import { readAuthoredEdgeCss, styleEdgeResolveId, withinRoot } from './style-assets-edge.ts';
import { styleAssetRegistryKey, urlOnlySheetAdapterModule } from './style-assets-identity.ts';

/**
 * The SSR-build plugin: serves the server half of the protocol. The sheet
 * adapter embeds the authored file's bytes — the same bytes the client build
 * emitted content-hashed — so the DSD `<style data-oe-static-styles>` text
 * and the client sheet cannot drift: one file, one fact (P6).
 * `StyleSheet` is element's cross-realm constructor: the SSR shim parses the
 * rules the serializer reads back through `cssRules` (collectStaticStyleCss),
 * exactly the legacy path's text channel.
 */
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
    async load(id) {
      const registryKey = styleAssetRegistryKey(id);
      if (registryKey === undefined) return null;
      const request = buildStyles(styleContext).requests.get(registryKey);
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

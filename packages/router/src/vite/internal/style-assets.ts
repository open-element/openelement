// Module split (ADR-0189): the authored-sheet channel is ONE artifact lifecycle — registry edge, `\0`-virtual graph id, one Vite-processed text, content hash, emitted `.css` name, client asset manifest entry, SSR-declared URL, dev-server resource and the adapters handed to the module graph must all name the same sheet — so the five concerns now live in sibling modules (asset identity/adapter text, the sheet edge + client emission, server-rendered discovery, the SSR-build plugin and the dev channel) behind this one entry path; the boundary and the contract are unchanged.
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

export {
  fetchSheetAdapterModule,
  inlineCssModuleText,
  styleAssetFileName,
  styleAssetGraphId,
  styleAssetHash,
  styleAssetRegistryKey,
  type StyleAssetRecord,
} from './style-assets-identity.ts';
export {
  clientStyleAssetPlugin,
  cssAssetUrl,
  type StyleAssetEmission,
  type StyleAssetEmitContext,
} from './style-assets-edge.ts';
export {
  serverRenderedStyleEdgesPlugin,
  type ServerRenderedSeeds,
} from './style-assets-server-edges.ts';
export { serverStyleAssetPlugin } from './style-assets-server-build.ts';
export {
  devAuthoredIslandStyleGraphIds,
  devAuthoredIslandStyleKeys,
  devAuthoredIslandStyleUrls,
  devAuthoredStyleDigestOfPath,
  devAuthoredStyleUrl,
  devSheetAdapterModule,
  devStyleAssetPlugin,
  devStyleDigest,
} from './style-assets-dev.ts';

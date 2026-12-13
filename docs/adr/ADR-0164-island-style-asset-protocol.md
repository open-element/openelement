# ADR-0164: Island style asset protocol

- Status: ACCEPTED
- Decided: 2026-10-07 (issue #1553)

## Ownership

Router owns the style graph of each build and dev server. The scan records
declared local and installed-package styles in the existing build context.
Client, SSR and dev adapters resolve the same edges there, with a dev digest
index scoped to the same context. The Compiler emits the admitted imports and
generated style descriptors. The Router registry owns edge coordinates, and
Vite processes the sheet bytes.

The process-wide registry let an overlapping dev server replace another
server's edge records. Context ownership gives each server its own records
and lets a production phase reconstruct its edges from the same admission
facts. The two-server HTTP regression in `dev-css-dual-consumer.test.ts`
exercises this boundary.

## Delivery

Keep an independently cacheable URL for each processed sheet. The native CSS
import attributes trial could reject imports or inline assets in the build
toolchain. A single fetch adapter gives the browser and server the same URL
while allowing client code to construct a sheet.

- Admit declared `IslandConfig.styles` edges before transformation. Key light
  styles by file and tag so two hosts can scope the same source independently.
  Intercept registered edges before Vite's default CSS handling and reject
  undeclared edges. Preserve ordinary CSS imports of the same file.
- Vite processes the CSS through `?inline`. Resolve emitted asset references
  with `getFileName` and emit the processed sheet with a content hash.
  Discover server-only roots through `style-assets-server-edges.ts`.
- The browser adapter fetches the URL and awaits `CSSStyleSheet.replace`.
  Preserve URL identity in `STYLE_SHEET_URL` and propagate load or parse
  failures through `STYLE_SHEET_READY`. The server adapter needs only the URL.
- Dev URLs respect the configured base and Vite's transformed asset references.
  HMR must update both ordinary CSS and authored island consumers.

## Rendering and ownership

For shadow SSR, emit marked stylesheet links before content inside declarative
shadow DOM. Pass typed `styleLinks` separately from generated content. Claim
skips and retains the links without adopting a second copy. For light SSR,
collect stylesheet links as document resources in the head.

On client mount, `CompiledStyleScope` owns its additions to a shadow root's
`adoptedStyleSheets` and removes only those additions at teardown. Light
styles share the containing tree or owner document. Scope them with native
`@scope (<tag>)`. Project `:host`, `:host(sel)` and `::slotted(sel)` to
`:scope`, `:scope:is(sel)` and `slot > :is(sel)` respectively. Keep
`@charset`, `@import` and `@namespace` outside the scope.

## Verification

Router tests `dev-authored-css.test.ts`, `dev-css-dual-consumer.test.ts` and
`light-css-scope.test.ts` cover graph isolation, updates and selector handling.
Element tests `generated-element-dsd-ssr.test.ts` and
`compiled-server/generated-light-styles.test.ts` cover the server handoff.
`www/e2e/dsd-layers.spec.ts` checks browser rendering.

# ADR-0164 appendices — island style asset protocol spikes (reproduced)

Appendices A–D of [ADR-0164: island style asset protocol](../ADR-0164-island-style-asset-protocol.md),
preserved verbatim: the reproduced spike records and the native CSS module-script
support matrix that the decision cites. The decision text, amendments and the
prior-art record stay in the record.

## Appendix A — Spike a: vite interception point (reproduced)

Toolchain: repo `vite 8.0.16` (rolldown `1.0.3`), programmatic `build()` in a
`/tmp` sandbox, `format: 'esm'` (the client build's format,
`packages/router/src/cli/build-client.ts:496,556`).

- **Native form fails (reproduces the contract's empirical finding).**
  `import sheet from './x.css' with { type: 'css' }` →
  `[MISSING_EXPORT] "default" is not exported by "x.css"`. The bundler
  resolves the CSS file as an ES module with no default export; vite's CSS
  transform never turns it into a CSS module script.
- **`enforce: 'pre'` + `resolveId` + `load` is the interception point.** With
  the plugin at `enforce: 'pre'`, returning a resolved id for
  `comp.oe-style.css` and a load result: build OK; the load hook's returned
  adapter JS became the module content (a post-phase transform probe saw the
  adapter code, not CSS); the real `.css` asset was emitted from the load
  hook via `this.emitFile({ type: 'asset', fileName: 'assets/comp.css' })`
  and landed byte-identical in the output.
- **Normal phase does not intercept — it is not a preference but a hard
  ordering fact.** The same hooks without `enforce: 'pre'` reproduced
  MISSING_EXPORT: core CSS/rolldown handling runs before user normal-phase
  plugins, so `resolveId`/`load` never answered.
- **The vite build manifest does not record `emitFile` assets** (only entry
  chunks appear in `.vite/manifest.json`). The router build's asset-to-URL
  mapping must therefore come from the plugin's own `emitFile` bookkeeping —
  consistent with the router client build being the artifact's single owner.

## Appendix B — Spike b: webpack 5 consumer behavior (reproduced)

Toolchain: `webpack 5.111.1`, minimal consumer in a `/tmp` sandbox, three
scenarios against the protocol's shapes:

1. **Fetch adapter module (the protocol's fallback form): clean.** webpack
   consumed the TLA adapter module with its async-module machinery, and
   natively handled the `new URL('./comp.css', import.meta.url)` asset
   reference: it emitted `comp.css` as a real hashed asset
   (`42680d6884c5c3c1febd.css`) and handed the adapter the runtime URL. The
   fallback adapter's two needs — JS bundling of the module and a URL for
   the asset — are both met without any loader.
2. **Native import-attribute form: webpack downgrades it.** With a
   side-effectful consumer,
   `import sheet from './comp.css' with { type: 'css' }` compiled to
   `new CSSStyleSheet(); sheet.replaceSync(':host{color:#639}')` — the sheet
   semantics survive (a real constructable stylesheet, no document-head
   injection), but the CSS bytes are **inlined back into the JS chunk**,
   exactly the delivery shape #1553 exists to eliminate, with no `.css`
   asset emitted and no error. A consumer bundler silently voids the
   zero-inline guarantee if the native form leaks into consumer builds.
   (Earlier, with a tree-shakeable consumer, the same import compiled to an
   **empty chunk** — the shape can vanish without any diagnostic.)
3. **Conclusion (documentary per the contract):** the cross-bundler contract
   is the adapter module + asset URL, not the native import attribute. The
   bundler matrix records: rolldown 1.0.3 fails closed (MISSING_EXPORT);
   webpack 5.111+ silently inlines the native form; both consume the adapter
   form faithfully.

## Appendix C — Spike c: native CSS Module Script support matrix

caniuse-level facts (MDN browser-compat-data queried in-session from the
published `@mdn/browser-compat-data` package; esmodules.com matrix, current
as of late 2026):

- **Constructable stylesheets** (`CSSStyleSheet` constructor, `replace()`,
  `replaceSync()`, `adoptedStyleSheets` on `Document` and `ShadowRoot`) —
  Chrome/Edge 73+, Firefox 101+, Safari 16.4+. Universal in 2026. This is
  the platform basis of **both** adapters.
- **Import attributes, `with` syntax** — Chrome/Edge 123+, Firefox 138+,
  Safari 17.2+, Node 18.20/20.10+. Baseline 2025 (MDN: newly available since
  April 2025). The earlier `assert` syntax: Chrome 91+, never in Firefox or
  Safari.
- **CSS module scripts, `with { type: 'css' }`** — Chrome/Edge 123+,
  Firefox 147+, Deno 2.9, Bun; **Safari: not implemented** (through Safari
  27, released 2026-09). `assert { type: 'css' }`: Chrome/Edge 93+ only
  (web.dev).

Conclusion: the native adapter cannot be the only form — Safari, a
first-class delivery target, has no native channel today. The dual-adapter
ruling is not defensive engineering; it is the support matrix talking. The
fetch adapter's platform basis (constructable stylesheets) is itself
universal, so the fallback loses nothing the native form would gain beyond
the one fetch.

## Appendix D — Spike d: fetch + `CSSStyleSheet.replace()` fallback adapter, TLA behavior

- **Module-evaluation ordering (Node ESM, reproduced).** An adapter module
  with top-level `await fetch(...)` + `await sheet.replace(...)` exported
  the fully-populated sheet: the importing module's body ran strictly after
  the adapter's awaits resolved (`[adapter] sheet ready` before
  `[island] module evaluated`). This is spec behavior: a TLA dependency
  makes the module async, and importers cannot evaluate before it settles.
- **Failure mode is fail-closed (reproduced).** When the adapter's
  fetch/replace chain rejected, the importing module never evaluated — no
  island code runs against an empty sheet.
- **Bundler propagation (vite 8.0.16 / rolldown 1.0.3, reproduced).**
  `format: 'esm'` builds preserve the TLA verbatim at the chunk's top level
  (static-importer chunks become async modules; dynamic-importer chunks
  already await the `import()`), so the ordering guarantee survives
  bundling. `format: 'iife'` hard-fails at build time:
  `[UNSUPPORTED_FEATURE] Top-level await is currently not supported with the
  'iife' output format` — the async-module contract surfaces as a build
  error, never as silent reordering. The repo's client build is ESM
  (`packages/router/src/cli/build-client.ts:496,556`); any future consumer
  that must ship iife/umd over an island chunk carrying the adapter fails
  its build instead of shipping a broken ordering — the correct, fail-closed
  direction. webpack 5.111.1 handled the TLA module through its own
  async-module machinery (Appendix B).
- **`replace()` semantics** (MDN, platform fact): resolves to the sheet,
  rejects on `@import` (constructable sheets cannot load nested
  stylesheets) — the emitted asset must therefore be a flat sheet, which
  the v1 static admission already guarantees.

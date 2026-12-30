# Changelog

## 1.0.0-beta.3

Status: local release candidate from source (`sourceVersion` `1.0.0-beta.3`); not yet
published to npm. Registry read-back on 2026-12-27 still serves `1.0.0-beta.2` as
`latest`/`beta` for the three active release-line packages.

Use Node.js 22.12 or newer (`>=22.12.0`). Once published, start a project with
`npm create @openelement@1.0.0-beta.3 my-app`.

### Three-package publish closure

- The npm release line is now three packages, published in dependency order:
  `@openelement/element`, `@openelement/router`, and `@openelement/create`.
  `@openelement/compiler` and `@openelement/protocol` remain workspace-only source
  packages (`private: true`) inlined into `@openelement/element` JavaScript and
  declarations; `@openelement/ui` stops publishing (`private: true`).
- Packed manifests carry `engines.node` `>=22.12.0`, derived from each package's
  own `package.json` instead of the root workspace engine floor. Dependencies in
  packed manifests are derived from emitted JavaScript externals, never
  `workspace:*` ranges or unpublished workspace packages.
- `@openelement/router` declares `@openelement/element` as a single-direction
  runtime dependency in its packed manifest: Router imports Element at runtime
  for the Native renderer and the shared inlined Protocol helpers, and Element
  never depends on Router. Generated component packages declare a peer range of
  `@openelement/element` (e.g. `>=1.0.0-beta.3 <1.0.0` for a beta compile) and
  validate the consumer runtime version against that range (`RUNTIME_MISMATCH`).

### Authoring, routing and component packages

- `defineElement` / `element(options?)` / `openElement(options?)` form the public
  component and application Vite entry surface (`@openelement/element/vite`,
  `@openelement/router/vite`).
- Component package manifests import `ComponentManifest` from
  `@openelement/element/package` (also exported from the Element root) and carry
  `componentManifest.runtime` version range compatibility instead of exact
  version equality, with zero `@openelement/protocol` or `@openelement/compiler`
  references in staged `.js`, `.d.ts` or `package.json` files.
- Routing and form lifecycle add CSRF protection, structured error codes,
  canonical route contracts, production claim validation and hydration recovery,
  and Declarative Shadow DOM (DSD) style delivery contracts.

### Breaking removals (Step 4 cleanup)

- `openPipeline()` and its `OpenPipelineConfig` type are removed from
  `@openelement/router/vite` (including the default export). Use
  `openElement()` with `routesDir` / `islandsDir` /
  `island: { upgradeStrategy }` / `build: { outDir }` instead of the old
  `routes.dir` / `island.dir` / `output.outDir` spellings.
- `defineConfig()` and `OpenElementUserConfig` are removed from
  `@openelement/router`. `openelement.config.ts` is no longer read; configure
  the framework with `openElement({ ... })` in `vite.config.ts`, alongside
  Vite's own `defineConfig()`.
- `definePage`, `defineIslandConfig`, `defineConfig` and `openPipeline` are
  removed from the author surface with no compatibility shims. Page modules
  default-export a function page and declare optional named `head`, `render`,
  `loader`, `action`, `actions`, `staticPaths` and `middleware` exports; an
  island sidecar is a plain `openElement` object. `app/components` is the
  island directory (`app/islands` fails with `OE-MIGRATE-002`), nested
  `routes/_middleware.ts` is refused with `OE-MIGRATE-001`, and `_error.tsx`
  boundaries catch nearest-up page, layout and render errors while preserving
  `redirect()`, `notFound()` and fetch-action channels. The `./lifecycle`
  entry and public `./cli/*` subpaths are no longer exported. Lit is retained
  as an optional renderer (`./lit`, `./lit/hydrate`) alongside the Element
  native renderer, and Hono remains the default composition engine inside
  the WinterCG runtime, encapsulated behind the WinterCG author contract.

## 1.0.0-beta.2

Beta2 slims down `@openelement/router`'s installed dependency tree, adds a
first-party Lit T2 Declarative Shadow DOM SSR adapter (`@openelement/router/lit`),
eliminates silent setup-time reactive snapshot traps, and proves a heterogeneous
Web Components architecture (0-JS Router+Oros, Lit T0, Web Awesome T2 DSD SSR,
and compiled Element T3) on the official documentation site.

Use Node.js 24.2 or newer. Start a project with
`npm create @openelement@1.0.0-beta.2 my-app`, or run `npm create @openelement my-app`
to follow the `latest` tag.

### Breaking removals

- **First-party UnoCSS provider retired**: `@openelement/router` no longer
  bundles `unocss`, `open-props`, or `postcss-value-parser`. Mount UnoCSS (or
  any other CSS Vite plugin) directly in `vite.config.ts` if needed.
- **Markdown/MDX route compilation handed off to `@openelement/oros`**:
  `@openelement/router` no longer bundles `marked` or compiles `.mdx` routes
  directly; use `@openelement/oros` (`oros content`) for Markdown, Markdoc, and
  MDX content pipelines.

### First-party Lit T2 DSD SSR adapter and Web Awesome interop

- Added `@openelement/router/lit` (`createLitSsrAdapter`, `renderLitSsr`,
  `renderLitSsrSync`, `renderLitTrustedHtml`) and `@openelement/router/lit/hydrate`
  (`hydrateLitElements`, `hydrateLitTags`, `whenLitDefined`) with `lit`,
  `@lit-labs/ssr`, and `@lit-labs/ssr-client` as optional peer dependencies
  (zero added bytes for apps that do not use Lit).
- Added `externalStyleHref` on `LitSsrOptions` to extract Declarative Shadow DOM
  `<style>` blocks into external `<link rel="stylesheet">` assets for strict-CSP
  / zero-inline-`<style>` delivery.
- Added `ShimStyleSheet.cssText` in `@openelement/element` and spec-compliant
  `observedAttributes` finalization in Router's SSR `customElements.define()`
  polyfill so Lit and Lit-based UI libraries (such as `@awesome.me/webawesome`)
  render full Declarative Shadow DOM and attributes during SSG/SSR.
- Added isolated `lit`, `lit-hydrate`, and shared `webawesome-shared` Rolldown
  chunks so T0 pages never load `@lit-labs/ssr-client` and each `wa-*` island
  loads lazily per tag.

### Leaner Router, Vite 8 build pipeline, and CSS optimization

- Moved `typescript` and `postcss` build-time parser ownership out of
  `@openelement/router` into `@openelement/compiler/internal/*`, removing both
  from packed Router installs.
- Refactored Phase 1–3 build orchestration onto Vite 8 `createBuilder` /
  `buildApp` (`packages/router/src/vite/build-pipeline.ts`), delegated local
  Node HTTP serving to UnJS `srvx/node`, delegated child process helpers to
  `tinyexec`, and simplified CLI argument parsing with Node 24 native
  `node:util` `parseArgs`.
- Minified Tailwind Shadow DOM component stylesheets via `@tailwindcss/node`
  `optimize({ minify: true })` and stripped shadow-ignored `@font-face` blocks
  while retaining them in the document stylesheet.

### Compiler diagnostics and server-only ergonomics

- Added compile-time advisory warning `OEC9045` when a setup local captures a
  reactive `props`, `signal`, or `computed` value and is read in tracked JSX or
  `computed` slots, projected through `openelement.diagnostics/1` and `/errors`.
- Exempted server-only generated elements declaring `hydrate: 'none'` from
  `OEC9045`, eliminating unnecessary `computed()` wrappers in zero-JS layouts.
- Admitted composing SSR shadow island stylesheets once post-recipe host
  refresh proves a DSD host producer, and added automated production-build
  gating for `examples/quote`.

### Official site (`www`)

- Split `/reference` into `/reference/` overview + per-package pages
  (`/reference/{protocol,element,compiler,router,create,ui}`) backed by static
  `reference-index.json`, cutting `/reference/` HTML from 821/894 KB to 86 KB.
- Replaced `@zag-js/combobox` with a native `<dialog>` + zero-dep WAI-ARIA
  combobox (`open-search-combobox`: 107 KB → 10 KB) and rewrote
  `open-registry-lookup` declaratively with zero manual DOM stitching.
- Adopted four-tier heterogeneous rendering on `www`: 0-JS Router+Oros pages,
  5 light Lit T0 islands, Web Awesome T2 DSD SSR components (`<wa-badge>`,
  `<wa-callout>`, `<wa-button>` with external `/wa-*.css`), and Element T3
  stateful islands.
- Reorganized EN/ZH documentation by product line (`START`, `ROUTER`, `ELEMENT`,
  `OROS & LIT`, `REFERENCE`, `PROJECT`) and added the bilingual Lit & Web
  Awesome interop guide.

## 1.0.0-beta.1

Beta1 is HTML-first progressive enhancement: server-rendered pages, links and
forms work before scripts run, and islands enhance individual interactions in
place without losing the draft, focus, selection or node identity. HTTP is the
transport underneath the HTML product, not the framework's identity.

Use Node.js 24.2 or newer. Start a project with
`npm create @openelement@1.0.0-beta.1 my-app`, or run `npm create @openelement my-app`
to follow the `latest` tag. `1.0.0-beta.1` is published under `latest` and
`beta`; the `alpha` tag remains on `1.0.0-alpha.20`.

### HTTP and server entries

- The default explicit-HTTP entry is a plain WinterCG
  `(request, env?, platform?) => Response` handler. Hono remains the internal
  default composition engine behind that boundary; export a Hono app directly
  as an escape hatch, or bring any framework app exposing `.fetch`.
- `createPageHandler` again returns the framework-neutral `HttpHandler`.
  Mount it on a Hono route with the new `toHonoHandler(handler)`, or wrap a
  Hono app for the default entry with `toFetchHandler(app)`; both are exported
  from `@openelement/router/hono`. `createHonoAdapter` remains available.
- Generated Framework Mode entries and the emitted Nitro handler now use the
  same standard fetch contract. Plain handlers are called positionally, not
  with an event object. HEAD dispatch from wrapped host requests (for example
  Nitro's Node request) now builds a fresh dispatch Request instead of
  cloning the host wrapper.
- Hono `5.0.0` is a regular Router dependency and the replaceable internal
  default engine, not an optional peer. Element and Compiler remain optional
  peers for Router consumers. Vite must be `8.1.7` or newer, and
  `@hono/vite-dev-server` is no longer used.

### Starter and examples

- `@openelement/create` adds an explicit-HTTP starter. One shared template
  (`--template http`, or `--http=<mode>` which implies it) selects only the
  server entry: `wintercg` (default; thin handler over Hono),
  `hono` (Hono exported directly) or `fetch` (plain `createRouteMiddleware` +
  `createPageHandler`, no Hono import). `showcase` and `oros` are unchanged.
- `lit-quote` and `mixed-quote` use the thin default (`toFetchHandler(app)` +
  `toHonoHandler(createPageHandler(...))`); `cloudbase-orders` and
  `worker-orders` remain pure fetch examples. `standalone-vite` is covered by
  an automated production-build gate
  (`packages/compiler/__tests__/standalone-vite-example.test.ts`); the other
  six examples remain manual acceptance inputs.

### HTML, UI and delivery

- Streaming SSR and streaming islands deliver complete usable HTML before
  scripts run; islands enhance in place and retain drafts, focus and node
  identity across updates. Forms submit natively without JavaScript; form
  actions answer 303 PRG redirects, 422 validation re-renders and RFC 9457
  problem JSON for fetch callers.
- Generated controls keep their form state through claim and projection
  (checkbox/radio/select/textarea, disabled/readonly and option dependencies),
  and scoped elements let the same child tag have different implementations
  in different roots.
- The site copy buttons now announce copy success/failure through a hidden
  `role="status"` live region outside the button; repeated messages are
  repeat-safe for screen readers and the status returns to rest with the
  visible label. Search inputs opt out of autocorrection and use
  `enterkeyhint="search"`.
- The search dialog is the native modal `<dialog>` itself, with native top
  layer, inert page, Escape/cancel, focus return and `closedby="any"` light
  dismiss (plus a pointer fallback for engines without `closedBy`); initial
  focus uses `autofocus` with a reopen fallback, and scroll containment uses
  `overscroll-behavior` on `:modal` and `::backdrop` instead of a root
  overflow lock. Manual focus trapping, close-focus handoff and Escape
  interception were removed, keeping one-shot focus protection while the
  combobox runtime lands.

### Release and tooling

- Repository tooling is 12,947 lines after the cuts (from 47,089) and the
  final release helpers, while keeping the release chain (pack/publish,
  publint + attw artifact checks, starter smoke), seams, examples,
  public-interface snapshot and markdown lint. Generic one-off validators
  were retired; docs links are maintained by hand with markdownlint.
- Release ledger and catalog have single sources of truth:
  `www/content/releases.json` is generated from
  `docs/release/release-state.json`, `tools/release/sync-registry-state.ts`
  refreshes only the registry blocks, verification date and
  `latestPrerelease` from read-only npm dist-tag queries (`--check` reports
  drift), and `tools/release/stamp-release-version.ts` mechanically writes
  version stamps and README preview lines from the target version.
- Release publishing now requires `refs/heads/main` and an exact checked-out
  SHA, uses a digest-bound surface check, restores subset dependency-closure
  checks, advances both `latest` and the channel dist-tag (alpha for
  `1.0.0-alpha.x`, beta for `1.0.0-beta.x`) with a downgrade guard, and
  uploads a receipt on success. Refreshing the release ledger from npm
  read-back (`sync-registry-state.ts --write`) and creating the GitHub
  Release/tag remain manual owner follow-ups; `www/content/releases.json` is
  generated from the ledger.

### Upgrading from Alpha20

- Explicit HTTP server modules should export a standard WinterCG fetch
  handler or a `.fetch` app. Handlers written as `({ req, env }) => Response`
  must switch to `(request, env?, platform?) => Response`.
- Update Hono to `5.0.0` when using the Hono adapters. Route-only consumers
  should export a `.fetch` app or wrap their app with `toFetchHandler(app)` if
  they want the thin default. Nitro route shims should call the generated
  default export with `(event.req, env, event.platform)`.
- The alpha-era local `version-bump` and consumer-matrix scripts are retired;
  release version prep uses
  `tools/release/stamp-release-version.ts <version> --write` (dry-run by
  default) to write the manifests, `packages/create/src/version.ts`,
  `docs/release/release-state.json` `sourceVersion`/`activeTarget`/`maturity`
  and README source-preview lines in one pass.

Oros has its own version and [release notes](./oros/CHANGELOG.md).

## 1.0.0-alpha.20

Alpha20 is the final planned alpha. Start a project with Node.js 24.2 or
newer using `npm create @openelement@1.0.0-alpha.20 my-app`.

### Application changes

- **Scoped elements.** Use `scopedElements` on a shadow island to give
  the same child tag different implementations in different roots. The
  outer islands still need distinct names. Browsers without native scoped
  registries retain the readable server HTML.
- **TSX.** Component parameters support nested object destructuring,
  aliases, defaults and rest properties. Destructured values are snapshots.
  Read changing values from `props` in JSX. Intrinsic elements accept
  conditional spreads through local aliases with matching keys. Local
  helpers can return early or read the row index inside a list mapper.
- **Router.** Route-only applications can install Router without Element.
  The optional Hono adapter requires Hono 5 or newer. HEAD handling now
  cleans up response bodies across generated routes and adapters.
- **HTML and UI.** Keep plain HTML static and load interactive islands
  on demand. Import UI constructors for scoped use. The custom elements
  manifest describes property-only inputs such as `copyLabel`.

### Upgrading from Alpha19

Update Hono before using the adapter. Framework dependencies now use
minimum versions. Commit the application lockfile to reproduce the
resolved package set. For server-rendered properties, fill array holes
before passing values across the JSON boundary.

Each package includes an `agent-docs.json` index and offline task files.
Oros has its own version and [release notes](./oros/CHANGELOG.md).

## 1.0.0-alpha.19

Alpha19 makes nested TSX lists easier to write, keeps form state alive during
more page edits and sends less JavaScript to interactive pages.

Use Node.js 24.2 or newer. Start a project with
`npm create @openelement@1.0.0-alpha.19 my-app`, then run `npm run dev` in
`my-app`. The [getting started guide](https://openelement.org/guide/getting-started/)
walks through your first page.

### What changes in an application

- **TSX and lists.** Write conditional rows, nested lists, mapper locals and
  component prop spreads directly in TSX. The compiler follows type-only
  imports and TypeScript path aliases. Server rendering and client adoption
  agree on sparse arrays, local evaluation order and duplicate keys.
  New native rows skip redundant attribute reads on mount. Updates still
  check live DOM values to repair external edits and support mutable objects.
- **Page edits.** Changing a single literal text node in an eligible static
  page can now preserve the document, selection and interactive islands
  without rerunning loaders. A syntax error leaves the working page visible.
  Structural edits and ambiguous matches still trigger a reload.
- **Server responses.** Pages, form actions, 404s and errors encode HTML
  segments as the consumer reads them. HEAD and cancellation can skip unused
  work. Loaders and rendering still finish before the response starts.
  Static pages can ship without scripts or an activation manifest.
- **Routing.** The client, WinterCG dispatcher and static server share a
  matcher. A GET-only `api/new.ts` takes precedence over `api/[id].ts`.
  A POST to `/api/new` returns 405 with `Allow: GET, HEAD`. Paths beginning
  with `//` remain distinct from paths beginning with a single slash.
- **Starter and docs.** The starter follows the website's design. Search
  prioritizes full title matches among visible results. The
  [order editor](https://github.com/open-element/openelement/tree/alpha.19/examples/order-editor)
  shows the same workflow in JSX and TSX.

### Alpha18 and Alpha19 on the same Apple M2

These are local production builds of `1.0.0-alpha.18` and `1.0.0-alpha.19`
using selected workloads from two independent benchmark suites. They do
not establish an upstream ranking or predict performance on other machines.

[JS Framework Benchmark](https://github.com/krausest/js-framework-benchmark)
used a keyed 1,000-row table in headless Chrome 158.0.8127.109. Times are
medians of 15 retained samples per case. Total time includes rendering.
The script column measures just the JavaScript portion.

| Operation | Alpha18 total | Alpha19 total | Alpha18 script | Alpha19 script |
| --- | ---: | ---: | ---: | ---: |
| Update every tenth row (`03_update10th1k_x16`) | 25.7 ms | 20.9 ms | 7.2 ms | 4.2 ms |
| Swap two rows (`05_swap1k`) | 31.1 ms | 26.4 ms | 9.5 ms | 5.1 ms |

The table application's JavaScript fell from 18,886 to 14,541 bytes gzip
(23% smaller). This includes application code and shared chunks. Swapping
still reads unchanged rows, so the cost grows with the list.

[e18e framework performance](https://github.com/e18e/framework-performance)
ran the SSR throughput workload on Node.js 24.18.0. Both versions returned
1,000 rows in 99,563 bytes of HTML with no scripts. Across 5 runs,
median throughput moved from 265.0 to 521.7 requests per second.
The separate initial-load HTML measured 786 bytes gzip in both versions.

### Before upgrading

- Rebuild deployment output. Router accepts only v3 publish manifests.
  Verify the result with `npx oe publish --check`.
- Package islands need a `./manifest` export. Router reads the declaration
  without running the package root. The UI instance-state export and
  Element's internal styles entry have been removed.
- Use `head.stylesheets` and `head.scripts` for external resources and the
  Vite plugin's `criticalAssets` for preloads and inline critical CSS.
- Restart Node after adding or removing a nested `package.json` that changes
  package scope. An in-process Vite restart can retain the old scope.

[Full comparison](https://github.com/open-element/openelement/compare/alpha.18...alpha.19)

## 1.0.0-alpha.18

Alpha18 is the **Performance & Productization** release: cross-platform
correctness, the component-package product surface, a real application
qualification, and the browser-platform floor. No public import path or ABI was
removed; the only interface changes are additive and optional.

### Cross-platform correctness and dev stability (A18-01, #1841)

- The client build resolves the shared element runtime by its **bundler-resolved
  module identity** instead of a separator-normalized path guess, fixing the
  Windows-only single-copy failure of the published starter (#1836).
- A recipe-graph fact change now invalidates the consumer transforms in every
  environment graph, so a dev scan cannot leave stale component facts behind.
- **Dev-server recovery (#1827)**: editing a shared/page component while its
  source is transiently broken no longer leaves the route stuck on HTTP 500 —
  the generated-page host identity is re-attached from the classifier when a
  rescan reads a degraded row, and recovery is covered by real-dev-server tests.
- A SHA-bound `windows-latest` packed-consumer gate runs the packed starter's
  client build and the component-ABI harness on the candidate SHA; it found and
  fixed five Windows-only infrastructure defects plus one real product defect
  (win32 absolute module ids were never anchored project-relative).

### Measured performance (A18-02, #1838)

- Fixed-environment JFB baseline (two passes, official runner, OE arm): create
  1k **paint 24.4 / 24.7 ms** (target ≤30 ms, met), create 30.3 / 30.8 ms,
  replace 33.7 / 34.1 ms, update 22.3 / 22.1 ms, select 3.4 / 3.5 ms, swap
  28.0 / 27.6 ms, remove 19.0 / 19.1 ms, create-10k 316.1 / 318.2 ms, memory
  0.77 / 2.81 / 1.11 MB, size 50.6 kB raw / 16.9 kB gzip.
- An order-unchanged placement fast path skips the per-refresh placement set,
  tail scan and reconcile call when the order and attachment are unchanged; it
  is semantics-neutral (same-reference rewrites still run `update`, keeping the
  documented repair guarantee).
- **Not met, recorded honestly**: update/swap script ≤2 ms and remove ≤1.5 ms
  are architecture-bound for this design; the Owner withdrew those targets
  ([closure record](https://github.com/open-element/openelement/issues/1838)).
  No release claim is made for them.

### Browser platform floor (A18-03, #1839)

- The client router uses the **Navigation API** only; the History-API fallback is
  retired and the qualified browser floor is recorded
  ([ADR-0188](./docs/adr/ADR-0188-navigation-api-browser-floor.md)).
- The WebKit #604 upgrade-repair workaround is **retained**: the retirement
  condition was independently falsified on the qualified matrix, and the three
  failing morph shapes are pinned as a permanent three-engine regression test.

### Component packages (A18-04, #1842)

- New supported producer entry **`@openelement/compiler/package`**: a library
  package builds ESM component modules, a `componentManifest`, CSS assets and
  `.d.ts` declarations from its authored TSX
  ([ADR-0187](./docs/adr/ADR-0187-component-package-producer-entry.md)).
- The **stock Router consumes precompiled packages** with no hand-written host
  adapter or workspace alias: discovery, ABI/runtime validation, declared-entry
  import, compiled module witnessing, and coded fail-closed diagnostics.
- Package sheets are delivered through the existing style pipeline: light roots
  get a content-addressed `@scope` asset and exactly one document link, shadow
  roots use the shipped DSD/adopted-sheet carriers, and an unsupported composite
  shape fails closed with `OE_ISLAND_STYLE_SHADOW_UNWIRED`.
- Package declarations are consumed on the stock path (`tsc` names the installed
  `.d.ts`; wrong props fail with TS2322, a missing declaration with TS7016), and
  the **three-browser lifecycle** (SSR → claim → update → dispose, independent
  instances, disconnect/reconnect, claim-failure rollback, styles before/after
  activation) is qualified on Chromium, Firefox and WebKit.
- The fixture host adapter is retired from the consumer story; it survives only
  as the independent harness's host-contract simulator.

### ABI compatibility matrix (A18-05, #1837)

- Four **real exact-version cells** (A17/A18 compiled package × A17/A18 element)
  run on real artifacts: matching cells consume and render; cross-version cells
  fail closed with `OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH` naming both
  versions. Artifacts are never committed: the A17 element comes from the npm
  registry at its exact published version with integrity pinned, and the A17
  package is generated from the pinned Alpha17 tree and hash-verified in CI.
- Schema, ABI and runtime versions are reported independently. This release makes
  **no ABI-v2 and no N−1/range promise**; the contract is an exact runtime pin.

### Real application qualification (A18-06, #1843 / #1817)

- A typed CRM application (workspaces, list/filter/pagination, create/edit with
  one shared field component, server-side validation with accessible errors,
  original-filter return + focus) is built **only from packed tarballs**, with
  real SQLite persistence, database-backed sessions, and a documented production
  deployment (build/start supervisor, health, graceful drain, trust-proxy mode).
- The app is qualified on **Chromium, Firefox and WebKit** (real user path and
  no-JS reads) and its payload is recorded.
- The compiler admits the shapes the application needed, through the existing
  generated phases: **early-return guard chains**, **reactive `class`**, **JSX
  spreads with statically determinable keys**, **destructured props**,
  **`props.children` across modules**, **depth-2 composition**, **shared-child
  own state** (deterministic initializers only) and **child-edit dev
  invalidation**. Unsupported variants stay source-located coded refusals.
- Silent defects found by the real app are fixed: kebab-case boolean host
  attributes now seed correctly on light roots (#1846), and a composing light
  island's declared stylesheet is no longer dropped (#1847); an unrepresentable
  authored value fails closed instead of rendering the default.

### Dependency security

- Router raises the minimum versions of PostCSS and the optional Hono peer.
  The starter generates overrides for the patched dependencies of
  `@hono/vite-dev-server` in the formats npm, Bun, pnpm and Yarn read.
- The workspace updates its development tooling and transitive resolutions.
  The request-time validation fixture and its recipe use Zod 4.

### Fixes and cleanup

- Gate definitions are **phased descriptors** with an equivalence-pinned digest;
  checker and documentation authorities resolve descriptor-form gates instead of
  parsing the legacy argv literals.
- A machine-checked **file-size policy** (source ≤600, tests ≤1,000, docs ≤500
  lines; generated artifacts exempt) is enforced in `check`, with a grandfather
  ledger that may only shrink; the largest editors and several test/fixture files
  were split behaviour-preservingly (emitted bytes identical).
- Dead fixtures and duplicated test rows were removed with coverage moved to
  named owners; the fixture inventory is down to the ten fixtures that carry
  non-replaceable browser/packed evidence.
- CI and local tooling spawn subprocesses through the win32-aware helper, so pack,
  ABI and consumer steps run on Windows as well as POSIX hosts.

### Known limits

- Three JFB script targets are **NOT MET and Owner-withdrawn** (see above).
- The canonical e18e 12-key re-test requires the e18e app/server measurement cell;
  its runtime keys were already UNRUN for the Alpha17 baseline, so no before/
  after runtime claim is made. Supplementary local starter measurements are
  recorded in the release evidence.
- The CRM deployment evidence is a **local single-host production deployment**;
  public/TLS/multi-instance deployment is out of scope.
- Server-rendered composing shadow islands remain an explicit coded refusal.
- The file-size grandfather ledger is fully repaid: `check` scans 1,851 files
  with none above the ceilings and zero ledger entries; three append-only ADR
  historical records remain ratcheted. The ceilings continue to prevent
  regression, but line counts do not establish design quality.

## 1.0.0-alpha.17

Node.js 24.2 or newer.

### Delivery and runtime

- The client bootstrap and island catalogue are now selected from each rendered
  response. A document that carries no island, no enhanced form, no fragment
  target and no authored executable content ships HTML and CSS with **no
  framework JavaScript**; the built Site's 66 documents carry zero inline
  executable scripts, zero `<style>` blocks and zero `style` attributes.
- Embedded documents fail closed: an `iframe`/`frame`/`object`/`embed` whose
  isolation cannot be proven from the serialized markup keeps the bootstrap,
  including SVG/MathML integration-point children and `data:`-URL frames whose
  initial-document isolation is not a lifetime guarantee.
- Bootstrap dependencies and island activation files are derived from the
  emitted graph; cross-page speculation stays behind the existing explicit
  setting; viewport/media activations keep their deferred partition.
- Keyed list updates skip equal text and data-attribute writes and minimize
  placement after claim; early input is replayed to its nearest declared island.

### Composition

- Function components compose **across modules**: an island or recipe module may
  import a named function component and render it, with one compiled recipe
  entry per component identity, one static import per resolved module and an
  explicit claim-cursor handoff between modules. Cycles, non-static import
  forms, role conflicts and unsupported child shapes fail closed with coded
  diagnostics ([ADR-0185](./docs/adr/ADR-0185-cross-module-function-component-recipes.md)).

### Precompiled components

- A component package can ship a `componentManifest` with its compiled entries
  and be consumed without library TSX or a workspace alias. The consumer
  validator enforces exact schema/ABI/runtime versions, requires the declared
  entry to be an exported frozen object with exactly the declared callable
  phases, and fails closed with `OEIR_COMPONENT_PACKAGE_*` diagnostics
  ([ADR-0186](./docs/adr/ADR-0186-component-abi-metadata-and-version-range.md)).
  This is a **fixture-qualified** contract: stock-Router package auto-discovery,
  a package build toolchain and a version-range policy are not delivered.

### Removed (breaking)

- The generic Part Program executor, its serialized schema/validator, the class
  component authoring path and the page streaming machinery are retired.
- The `@openelement/element` export subpaths `./client-only`, `./no-blocks`,
  `./base` and `./internal/compiled/runtime` are removed; generated code imports
  `./internal/compiled/generated-element/shell`, `./internal/compiled/leaf-runtime`
  and the surviving public subpaths instead ([ADR-0177](./docs/adr/ADR-0177-internal-artifact-resolution-subpaths.md)).
- `validatePartProgram`, `PART_PROGRAM_VERSION` and the component exchange
  schema no longer exist. A consumer that imported them must move to the
  generated component API.

### Site and tooling

- The Site links one external View Transitions stylesheet and serves its theme
  and token styles from the document stylesheet (no per-page style blocks).
- CI captures fixture browser traces and failure artifacts; the independent ABI
  consumer harness runs inside full qualification.

## 1.0.0-alpha.16

- Function components power compiled native custom elements and server-rendered
  pages. Generated elements manage local `signal` and `computed` state, keyed
  lists, and retained DOM during claim and updates.
- Generated owners support lifecycle callbacks, context, native element refs,
  host access, and error handling. A client error handler works within its
  existing owner scope. Server rendering can report a failed nested expansion
  through `onNestedFailure` and keep rendering siblings.
- Generated custom elements support Declarative Shadow DOM, light and shadow
  stylesheets, Custom Elements Manifest output, and form participation through
  `ElementInternals`.
- The starter uses server function pages, a generated layout, and a stateful
  counter island. The packed consumer qualification covers the authored Board's
  keyed identity, pre-upgrade input, focus, selection, and cleanup in Chromium,
  Firefox, and WebKit.
- Router accepts JavaScript JSX alongside TypeScript TSX for compiled pages
  and islands. JavaScript authors can declare prop shapes with JSDoc.
- Local fixtures exercise the generated Nitro Node and Workers hosts, including
  public asset delivery, request isolation, and private artifact denial.

See the [compiler and element runtime](./docs/architecture/compiler-and-element-runtime.md)
for the current contract.

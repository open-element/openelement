# Changelog

## 1.0.0-alpha.19

Source version `1.0.0-alpha.19` (not yet published to npm; the registry serves
`1.0.0-alpha.18`). Node.js 24.2 or newer.
[Release state](./docs/release/release-state.json)

Alpha19 is the **ordinary TSX and routing-convergence** release. The Router now
has one matcher and one URL-to-route identity, the compiler accepts ordinary
TSX composition that previously stayed mount-only, and the incremental compiler
path was reworked. One public removal is breaking: `RouteTable` and
`RouteTableOptions` are gone, with no compatibility aliases.

### One routing core (#1854, #1856)

- `URLPatternRouter` is the only matcher and the only route-table constructor,
  shared by the client router, the WinterCG dispatcher and static serving.
  `RouteTable` and `RouteTableOptions` are removed; the public `./router` entry
  exports `URLPatternRouter` and `RouteOptions`.
- URL identity is decided once: a string beginning with `/` is parsed in
  pathname state, so `//a` stays a path and never becomes an authority; the
  pathname of `https://shop.example//a` is `//a` and has its own route
  identity, while `/` stays `root`.
- Matching delegates to `@openelement/url-pattern-list` 0.6.6
  (`matchPathname`); `fast-route-index.ts` is deleted in favour of a 134-line
  `route-match.ts` holding the method policy and parameter helpers. A literal
  exact map remains as the only duplicated lookup, guarded by registration
  order; explicit Route Mode patterns and injected non-native constructors keep
  the full `match(url)` path. Net source change: −291 lines.
- HTTP method policy is unchanged: implicit `HEAD` for `GET`, RFC 9110
  dispatch, and a sorted `Allow` list on 405.
- The Alpha18 route-precedence advisory is corrected: when `api/new.ts` and
  `api/[id].ts` overlap, the static route wins for `GET` and the dynamic route
  answers 405 with `Allow` instead of 200.

### Ordinary TSX authoring (#1854)

- Nested lists, conditional rows and component prop spreads compile; mapper
  locals run in authored order, and SSR and client adoption agree on sparse
  arrays and reads before local initialization.
- Guards keep their returns, including concatenated text and template text;
  async event handlers and local async function listeners are admitted;
  barrel and star re-exports, aliases and named default components resolve
  through the same admission.
- Typed props resolve through the project: relative type-only imports, named
  export lists, preferred type files and `paths` aliases all participate, and
  an unresolvable project type is refused rather than silently degraded.

### SSR list adoption (#1854)

- Entry templates can contain conditions, nested lists, component references
  and children projections; SSR emits the anchor, one key marker per item and
  the list end, evaluating the items expression once and each key once.
- Mapper-local declarations run in a fresh lexical scope on SSR, mount, claim
  and reuse; a failed initializer leaves the previous entry bindings available
  to already active slots; matching consumes duplicate key tokens in occurrence
  order.

### Compiler correctness and incremental performance (#1855)

- Module facts are frozen at the cache boundary. The old cache copied only
  `dynamicImportSpecifiers`; the other six arrays were shared, so one scanner
  could rewrite another scanner's analysis.
- Parsed `SourceFile`s are cached by path and text, so a Program rebuild only
  re-parses changed bytes. On a 20-island harness, “edit one file, invalidate,
  rebuild the batch” drops from **120.9 ms to 26.4 ms**; a source-text edit
  drops from **123 ms to 20.2 ms**.
- Type invalidation is scoped: declaration files keep the conservative reset,
  while a component edit drops only its own slot and the consumers whose
  recorded type effects name the file.
- The dev server now invalidates transformed owners when a declaration
  contributes, falls back to every owner for an unrecorded `.d.ts`, and resets
  the project after a compiler error so a reverted declaration recovers on the
  next request.
- The hand-written element-access expression fast path was removed; it had no
  hits in the reviewed corpus and element-access expressions take the general
  TypeScript path.

### Build, packaging and evidence (#1854)

- Declaration generation moved to Oxc; the build reuses parsed IR, compacts
  island claims and shares one pack staging workspace across all six packages.
  Independent no-emit checks run concurrently, and 23 generated article routes
  were deduplicated.
- Phase 1 declared bundle closures, including the site chrome stylesheet, are
  sealed into `dist-public` and `publish-manifest.json`; unreferenced plugin
  `emitFile` notes stay private.
- Component ABI v1 is unchanged. The `Alpha18 × Alpha19` matrix pins published
  `1.0.0-alpha.18` on the other side of four exact-version cells.
- New examples: `examples/order-editor` (paired JSX and TSX consumers),
  `examples/quote` and `examples/standalone-vite`. Property-based, differential
  and bounded-exhaustive suites cover the router, the element runtime and the
  compiler, alongside the three-engine browser qualification.

### Compiler and Router cleanup

- Removed the M02 Semantic IR prototype and its fixture-only compiler path.
  The generated leaf and element emitters continue to consume the production
  frontend.
- The browser-entry graph keeps its v1 artifact contract and Hono check.
  The retired executor denylist and its unreachable liveness check were removed.
- Router owns authored stylesheet declarations and resolved style edges for
  each build or dev server. Dev stylesheet updates and production delivery use
  the records owned by their own context.
- Static builds with a nested Vite root may emit only HTML and stylesheets.
  Their public output omits the client script and its activation manifest.
- Injected Router patterns receive the string input defined by the public
  `RoutePattern.exec` contract. Element telemetry disposers follow individual
  registrations, including successive registrations of the same callback.
- The build CLI revokes its previous publish record before loading Vite
  config, including when the prior build used a custom output directory.
  New publish records use v3 with invocation ownership. The reader also
  accepts existing v2 records. Use the matching Router tools to verify a
  newly built record.
- Removed the Compiler's shared style-registry exports, including
  `registerStyleEdges`, `registerStyleRequest` and `clearStyleRequests`.
  Router applications declare styles through `IslandConfig.styles`. Custom
  build hosts that used the registry own their stylesheet state and resolution.

### Measured performance

- Keyed workload in the JFB `03_update10th1k_x16` shape, Apple M2 and Chromium
  147: `1.0.0-alpha.18` **3.3 ms** versus this release **3.2 ms** — −3.03 %,
  below the harness noise floor. This release makes **no keyed-runtime
  improvement claim**.
- The incremental compiler number above is the measured local harness, not a
  whole-site build figure.

### Known limits

- The canonical e18e 12-key re-test is **UNRUN**: it requires the e18e
  app/server measurement cell, which is not in this repository. No runtime
  before/after claim is made.
- Three JFB script targets remain Owner-withdrawn from Alpha18; they are not
  re-claimed here.
- Importers that constructed a `RouteTable` directly must construct
  `URLPatternRouter` and pass `RouteOptions`.
- Restart the Node process after adding or removing a nested `package.json`
  that changes a module's package scope during development. Node can retain
  the old scope across an in-process Vite restart.
- Alpha19 is a source candidate. npm continues to serve `1.0.0-alpha.18` until
  the release train publishes.

## 1.0.0-alpha.18

Source version `1.0.0-alpha.18` (not yet published to npm; the registry still
serves `1.0.0-alpha.17`). Node.js 24.2 or newer.
[Release state](./docs/release/release-state.json)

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
  If you already have an app or install the optional dev server by hand, follow
  the [dev server upgrade guide](https://openelement.org/guide/deployment/#enable-or-upgrade-the-dev-server-dependencies).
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

Source version `1.0.0-alpha.17` (not yet published to npm; the registry still
serves `1.0.0-alpha.16`). Node.js 24.2 or newer.
[Release state](./docs/release/release-state.json)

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
  and the surviving public subpaths instead ([ADR-0184](./docs/adr/ADR-0184-alpha17-emitted-runtime-entry-retirement.md)).
- `validatePartProgram`, `PART_PROGRAM_VERSION` and the component exchange
  schema no longer exist. A consumer that imported them must move to the
  generated component API.

### Migration notes

- Replace `@openelement/element/client-only`, `./no-blocks` or `./base` imports
  with the default entry (or the generated entry the compiler emits). No
  compatibility alias is provided, by recorded decision (ADR-0155/0166/0184).
- Replace Part Program APIs with generated component functions; server JSX
  lowering keeps its node and binding types.
- A page that embeds a cross-origin frame it cannot sandbox now ships the client
  bootstrap. Pass the sandbox tokens when the frame is isolated, or accept the
  bootstrap cost.
- A precompiled component package must be rebuilt against this element version:
  ABI v1 pins the exact runtime version.

### Site and tooling

- The Site links one external View Transitions stylesheet and serves its theme
  and token styles from the document stylesheet (no per-page style blocks).
- CI captures fixture browser traces and failure artifacts; the independent ABI
  consumer harness runs inside full qualification.

## 1.0.0-alpha.16

Install the published Alpha16 starter with
`npm create @openelement@1.0.0-alpha.16 my-app` on Node.js 24.2 or newer.
[Release state](./docs/release/release-state.json)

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
- The SaaS reference app supports workspace creation and single-use invitation
  codes. Private attachments pass through server-side reservation and scan
  checks. Disposable PostgreSQL and Chromium fixtures cover the local flows.

See the [compiler and element runtime](./docs/architecture/compiler-and-element-runtime.md)
for the current contract.

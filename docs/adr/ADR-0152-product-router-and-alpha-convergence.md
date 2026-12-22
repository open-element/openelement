# ADR-0152: Element, Router, and the public 1.0 Alpha baseline

- Status: ACCEPTED / AMENDED (2026-11-03; Lit retirement decision. 2026-11-08 owner ruling: zero-compatibility retirement, implementation authorized. 2026-12-22 Beta 1 application renderers, HTTP entry and package boundaries)
- Supersedes: former 0.44 release topology, five-package boundary, and in-repository UI/application
  qualification
- Preserves: ADR-0148, exact-SHA release trust, protected promotion, fresh verification, and human
  release authority

## Current position (2026-12-22)

This record is layered; where an earlier section disagrees with this block, this
block prevails. The sections below remain the decision history.

- **HTML-first.** HTML is the product; HTTP is its transport. The first response
  is a complete server-rendered document whose content, links and forms work
  before any browser module loads; browser modules add progressive enhancement.
- **Public boundary is WinterCG.** Public OpenElement contracts stay
  `fetch(Request): Promise<Response>`: `createPageHandler` returns the
  framework-neutral `HttpHandler`; loaders and renderers keep OpenElement's
  `{ request, params, searchParams, url }` context; `@openelement/router/http`
  remains pure, framework-free WinterCG middleware; Route Mode matching stays
  independent of Hono. Outside the opt-in `@openelement/router/hono` adapter
  subpath (whose functions return Hono types by design), no Hono `Context` or
  `Handler` type appears in a public signature.
- **Hono is an internal default engine, not a public contract.** Hono `5.0.0` is
  a regular dependency of `@openelement/router` and the replaceable internal
  default HTTP engine. The generated Framework Mode runtime composes on Hono
  behind a thin WinterCG facade with `.fetch(request, env?, platform?)`; the
  default explicit HTTP entry is a thin WinterCG handler wrapping Hono (see
  `toFetchHandler` in `@openelement/router/hono`), with a direct Hono app/`.fetch`
  default export kept as an escape hatch. `@openelement/router/hono` also keeps
  `toHonoHandler` and `createHonoAdapter` for mounting handlers; the structural
  `.fetch` boundary leaves Hono replaceable.
- **Optional Element/Compiler peers** and the built-in development listener remain
  as recorded by the 2026-12-20 Beta 1 amendment and
  [ADR-0203](./ADR-0203-beta1-optional-framework-peers-and-vite-floor.md).

The 2026-09-16 hard-dependency statement, the 2026-10-07 framework-free
composition statement and the first 2026-12-22 wording that made Hono a public
default framework are superseded; they are retained below with banners for
history. [ADR-0202](./ADR-0202-beta1-http-entry-and-shared-protocol.md) and
[ADR-0203](./ADR-0203-beta1-optional-framework-peers-and-vite-floor.md) record
the detailed entry, speculation, Protocol and dependency decisions.

## Decision

### Public boundary

Element and Router are the public core. `@openelement/router` distributes Router;
the former Adapter Vite surface is now split between Element and Router tooling subpaths, and
`@openelement/create` is the independent bootstrap package. The first release on this boundary is `1.0.0-alpha.1`, a new public
baseline rather than a 0.x compatibility migration. The npm `alpha` tag is used for Alpha; `latest`
remains independently governed.

UI, showcase/site code, Reader/Mastodon, reference applications, and agent/control-plane
infrastructure are outside this repository. Their history remains in Git. Future reference apps
must consume packed or published artifacts from an independent environment.

### Amendment (2026-09-13): reconciled repository ownership

The ownership sentence above is superseded. Reconciled for `1.0.0-alpha.1`:

- Element and Router are the public framework core.
- Create is the supported creation entry.
- UI stays in this repository as an experimental product, outside the 1.0
  stable API promise.
- Site stays in this repository (`www`) as the official product
  surface.
- UI and Site consume the framework without extending its stable API. Release qualification builds consumers from packed artifacts.

### Router

Route Mode consumes explicit records. Its matching core is independent of Element, renderers, Vite,
filesystem access, and Hono. Hono integration is an optional HTTP adapter. One selected URL record
owns method policy; unsupported methods return 405. Query parameters and path captures remain
separate, and public browser projections exclude handlers and host bindings.

Framework Mode adds file routing, loaders/actions/forms, resolved Document meaning, navigation,
SSR/SSG, and official Vite integration. Native and Lit are separately qualified renderer modes.
They share application semantics, not renderer internals. Explicit and generated routes converge on
one `RouteTable`/`RouteResolution` model.

### Element and compiler delivery

Element is independently consumable: author, compile, pack, then load from ordinary HTML without
Router or workspace aliases. The private compiler is delivered through supported tooling and meets
the runtime only through versioned artifacts. Compiler, Node, and Vite implementation code must not
leak into browser output or browser declaration graphs.

### Generic dependencies

OpenElement consumes the independently maintained `@openelement/url-pattern-list` package with
source provenance and tests. URLPattern remains the platform/polyfill grammar owner. OpenElement
owns route records, methods, request lifecycle, and rendering semantics; none belong in the generic
list library.

### Repository reduction

Every replacement removes its displaced implementation, compatibility layer, duplicated truth,
one-off checker, and obsolete documentation. Git is the operational-history archive. Mature generic
checks run through their upstream tools; local scripts remain only for OpenElement-specific semantic
or distribution contracts.

## Admission

The exact final candidate must pass:

1. formatting, lint, types, tests, coverage, package/config/surface checks, and security tooling;
2. isolated packed worlds for Element, Router Route Mode, Native Framework Mode, and Lit Framework
   Mode;
3. Chromium, Firefox, and WebKit contract/application coverage plus the host scopes
   specified by the 2026-10-04 amendment;
4. clean source/browser/server/declaration dependency graphs and reproducible package artifacts;
5. required GitHub CI and security checks on the same SHA;
6. a fresh independent verifier, human review, and explicit maintainer GO.

Missing evidence is not a pass. A new candidate SHA invalidates prior candidate-bound evidence. Tool
availability, provider wrappers, historical evidence files, and self-review cannot substitute for a
required reviewer or check.

## Release-object hold

Pre-1.0 GitHub Release objects and Git tags are retained until a later explicit maintainer decision.
This convergence work must not delete or edit them. Publication, tag creation, Release-object
mutation, and dist-tag changes require explicit maintainer authority; this decision grants none.

## Amendment (2026-09-16): Hono's role stated precisely — SUPERSEDED

> **Superseded.** The current contract is the Current position above and the
> 2026-12-22 amendment below: Hono is a regular dependency and the internal
> default engine behind the WinterCG public boundary, not a public framework
> contract. This section is retained as decision history.

"Hono integration is an optional HTTP adapter" is amended to describe reality: Hono is a hard
dependency of Framework Mode as the internal composition layer of the generated server entry
(`new Hono()`, built-in middleware mounts, `app.notFound`), while every public authoring contract
(`@openelement/router/http`, `_middleware.ts`, API route handlers) speaks the dialect-free WinterCG
shape `(request, next) => Promise<Response>` adapted at that internal boundary; Route Mode's
matching core (`RouteTable`/`RouteResolution`) remains independent of Hono.

## Amendment (2026-09-16): Lit renderer mode is doctrine, not debt

`renderer:'lit'` is a first-class qualified renderer mode legislated by this ADR: a product
differentiator for the edge-runtime and WC-fullstack scenarios, not a platform-gap shim. Its
existence and removal are ADR-level decisions only. Qualification is enforced continuously by CI
(the `router-lit-framework` e2e specs run in the root `test:e2e` gate on every push); the spike
contract in `src/lit-ssr.ts` is the version matrix to consult when bumping lit or @lit-labs/ssr.
No periodic re-signing rituals, no consumer counting, and no adoption-based retirement triggers
apply; pre-release zero-consumption readings are void by construction.

## Amendment (2026-10-04, alpha8 review follow-up)

The 2026-10-03 amendment to ADR-0161 moved development, testing,
builds, packing, publication and qualification to Node with pnpm.
It supersedes two earlier requirements.

- The 2026-09-13 amendment still requires fresh verification against
  installed tarballs. Use `vp pack` and pnpm scripts. Workspace-relative
  source imports cannot substitute for installed packages.
- Admission item 3 originally included Bun and the former build host.
  The required scopes are Node, Nitro, Workers and the three browsers.

## Amendment (2026-10-07, #1560): the original positioning restored — SUPERSEDED

> **Superseded.** The Hono-free composition and optional-peer claim below were
> replaced on 2026-12-22: `hono` is a regular dependency and the internal default
> engine behind the thin WinterCG boundary. This section is retained as decision
> history.

The 2026-09-16 amendment above is superseded. "Hono integration is an optional HTTP adapter"
is true again, by construction this time: the generated server entry composes on an internal
WinterCG layer (`@openelement/router/server-runtime` — the request scope, the `(request, next) =>
Response` middleware chain, the fn-form API mounts, the route layer, and the 404 terminal), the
built-in middleware (request-id, logger, CORS, secure headers, CSP auto-nonce, action body
limit) are the runtime's own WinterCG middleware, and the SSG prerender is the build's own
static generator over the same dispatch — no `hono` import remains anywhere in `@openelement/router`
source. `hono` is an optional peer of `@openelement/router`; the one adapter is
`@openelement/router/hono` (`createHonoAdapter`), which mounts the entry's WinterCG handler
inside a consumer's own Hono app and is the only module that resolves the peer. The Nitro
production entry and the built-in development listener (`packages/router/src/vite/dev-server.ts`,
added by the 2026-12-22 amendment below) consume the entry's WinterCG export
`openElementHandler` directly and need no hono; `@hono/vite-dev-server` and the dev-only
`openElementDevFetch` / `GeneratedApp.devFetch` bridge are retired
([ADR-0203](./ADR-0203-beta1-optional-framework-peers-and-vite-floor.md)). Every public authoring contract is unchanged: `@openelement/router/http` keeps its exact
WinterCG shape, `_middleware.ts` and `middleware.use` remain `(request, next) => Response`, and
Route Mode's matching core remains independent.

Behavior parity with the replaced composition is deliberate: middleware ordering, the
`'/p/*'`-covers-`/p` scope semantics, the CORS preflight short-circuit and Vary appends, the
request-id validation, the security header set, the 405/Allow responder, the styled-404
terminal, and the SSG output naming are pinned by unit tests, the renderer-adapter byte pins,
and both read-only request-time oracles. One deliberate divergence: the logger's status
coloring is dropped — its color policy read `process.env`, which runtime code must not (P3).
The original change kept `virtual:open-hono-entry` and the corresponding filename
prefix to avoid build churn. Alpha19 retired both conventions. The serve-only plugin
loads the live SSR descriptor through Vite's module graph. The build-only plugin
identifies its empty scheduling entry by Rolldown metadata before output. Neither
entry is public, and the old identifier has no alias.

The Hono-free composition described in this 2026-10-07 amendment is superseded
by the 2026-12-22 amendment below. The thin, optional `@openelement/router/http`
contract and `@openelement/router/hono` (`createHonoAdapter`) remain.

## Superseding amendment (2026-11-03): one Native product direction

The owner terminates the independent OhMyLit product initiative (research,
development and brand launch) and formally starts retirement of the first-party
Lit renderer. This supersedes the 2026-09-16 "Lit renderer mode is doctrine"
amendment and the future Native/Lit parity obligation in Framework Mode and
admission above. Element and Router remain the two core products. The target is
HTML-first Full TSX with explicit Signals, hostless internal composition and an
explicit native CE boundary; see the [product model](../architecture/product-model.md).

This is a product-focus decision, not an adoption count or proof that Lit/DSD
cannot work. External consumers were recorded as unknown when this amendment was
written; on 2026-11-03 the owner declared that no external users exist (downloads
are CI and the owner's own pulls). The statement above is retained as the record
of what was known at the time. Alpha.15
still implements and supports the existing Lit mode; this amendment deletes no
implementation, export, dependency or test, and supplies no new qualification.
Existing Lit checks remain necessary until a separately qualified retirement
candidate replaces that support contract.

The last supported version, breaking prerelease, compatibility period and owner
for security handling are **OPEN**. Do not silently assign retirement to alpha16,
rewrite historical release evidence or promise indefinite security maintenance
of an old branch. Users may pin an old version and assess its risks. Before a
retirement release, publish migration notes covering configuration, `./lit`,
`./lit-ssr`, server-runtime exports, hydration and first-screen/SEO effects.
`renderer: 'lit'` must receive an explicit migration error, never silently select
Native. Native rewrites and client-only migration are distinct choices.

Preserve third-party Lit Web Components as client-only interoperability, including
properties/events and platform boundaries. This gives no automatic SSR admission
and no promise that OpenElement hydrates foreign Lit DSD. Migrate shared
leaf-graph, forms/readiness, navigation and safety assertions before deleting
renderer-exclusive fixtures. Complete exports/dependencies/generated surfaces,
negative tests and full candidate qualification together before release. A rollback
restores the whole compatible server/client/build set as a new candidate, not a
single dependency or an overwritten published version. No removal or publication
is authorized by this documentation-only stage.

## Owner ruling (2026-11-08) — zero-compatibility Lit retirement

The earlier Lit retirement decision assumed a Web Component host could serve as
the base of the whole rendering stack. That premise is wrong. A Custom Element
cannot carry the scope a full-stack plus front-render model needs. The execution
plan's M09 row and ADR-0173 already record the corrected boundary: only explicit
Native Export / Island Boundary sites generate a CE, and hostless function
components are never forced into elements. First-party Lit renderer support is
therefore an architecture dead end, not a version to be migrated away from
gradually.

Decision:

- **Close the four OPEN items above.** There is no last supported version, no
  breaking prerelease, no compatibility period and no security-owner window. No
  compatibility adapter, no dual renderer lane and no migration interval are
  provided; the cutover is a single deletion commit.
- **This is the deprecation decision** required before removing the public
  `./lit` and `./lit-ssr` subpaths (the retirement roadmap, retired into Git history on 2026-11-10, §3). It authorizes that
  removal and supersedes the closing sentence of the 2026-11-03 amendment,
  which withheld authorization for a documentation-only stage.
- **Standalone and immediate.** Retirement stays one change set outside the
  Alpha16/16b M-row spine and its G1/G2/M10 gates: the Lit path has no dependency
  on the generated path, so no gate is awaited. It is not merged into an M row.
- **Kept:** third-party Lit Web Components as client-only interoperability
  (the retirement roadmap, retired into Git history on 2026-11-10: KEEP / permanent); the explicit `renderer: 'lit'`
  migration error rather than silently selecting Native; and the requirement to
  move shared leaf-graph, forms/readiness, navigation and safety assertions to
  native or neutral fixtures before deleting renderer-exclusive fixtures.
- **Kept:** exports, dependencies, generated surfaces, negative tests and full
  candidate qualification must be completed together in the same change set.
  A rollback restores the whole retired set, never a single dependency.
- This ruling authorizes removal only; it is not a release action and changes no
  version line.

## Amendment (2026-12-20; recorded 2026-12-22): Beta 1 application renderers and HTTP boundary

Allow an application to use its own renderer for a complete document or
one subtree, including server rendering and hydration with Lit. This extends
the client-only interoperability scope above. The retired `./lit` and
`./lit-ssr` exports stay retired. The former `renderer: 'lit'` option still
receives a migration diagnostic. No framework-owned Lit adapter returns.

Route Mode matches explicit requests. The HTTP Vite entry serves the
application handler and builds the declared browser entries. A handler
can return its own Response, including a stream or redirect. For managed
pages Router runs the loader, page, layouts and error handling. The
application renders the resulting value and chooses where the browser
scripts appear. That renderer owns serialization and adoption of its DOM.
In the [mixed example](../../examples/mixed-quote/README.md) the Native
shell projects light DOM through a slot and Lit owns the quoted lines.
The components exchange properties and events across that boundary.

The Native preset owns its compiler project and file discovery. Generic
HTTP and Lit applications can omit both Element and Compiler. This keeps
existing Native pages on their compiler path without forcing an application
to compile its templates into elements. The tradeoff is that the application
must keep its server and browser renderers compatible and choose its own
recovery policy during development.

See the [Router import review](../architecture/beta1-plan.md#b1-01-router-compiler-import-review)
and the [packed starter smoke](../../tests/e2e/starter-smoke/README.md).
Rollback restores the earlier app configuration, manifest, lock and built
assets together. A Native application must retain its compatible Compiler.

The public `@openelement/router/vite/http` and `@openelement/router/document`
additions, the `speculation: 'headers'` option and the shared Protocol helper
surface are recorded in [ADR-0202](./ADR-0202-beta1-http-entry-and-shared-protocol.md).
The optional Element/Compiler peers, the removal of `@hono/vite-dev-server`, the
built-in development listener and the Vite `>=8.1.7` floor are recorded in
[ADR-0203](./ADR-0203-beta1-optional-framework-peers-and-vite-floor.md).

## Amendment (2026-12-22): HTML-first, WinterCG public boundary and Hono as internal default engine

This amendment replaces the earlier 2026-12-22 Hono amendment and supersedes the
Hono statements of 2026-09-16 and 2026-10-07. Beta 1 is HTML-first: the product
promise is a complete, server-rendered HTML document with progressive browser
enhancement; HTTP is the transport and entry, not the product identity.

- **Public contracts stay WinterCG.** `fetch(Request): Promise<Response>` remains
  the only public server boundary. `createPageHandler` returns the
  framework-neutral `HttpHandler`; loaders and renderers receive OpenElement's
  `{ request, params, searchParams, url }` context; `@openelement/router/http`
  stays minimal, optional pure-fetch WinterCG middleware and imports no framework;
  Route Mode matching stays independent of Hono. Outside the opt-in
  `@openelement/router/hono` adapter subpath, no Hono `Context` or `Handler` type
  appears in a public signature.
- **Hono is the replaceable internal default engine.** Hono `5.0.0` is a regular
  dependency of `@openelement/router`. The generated Framework Mode runtime
  composes on Hono behind its thin WinterCG facade: the request scope and
  generated `(request, next) => Response` middleware contract stay, while
  cross-cutting middleware is supplied by upstream Hono packages (`hono/cors`,
  `hono/secure-headers`, `hono/request-id`, `hono/logger`) as thin wrappers. HEAD
  is handled at the facade boundary. The facade's default export is a WinterCG
  handler with `.fetch(request, env?, platform?)`, not a raw Hono instance.
  Authoring contracts for `_middleware.ts` and `middleware.use` are unchanged.
- **Explicit HTTP applications use a thin WinterCG handler by default.** The
  documented `httpApp` server default export is
  `(request: Request, env?, platform?) => Response` — in the examples a thin
  wrapper around a Hono app built inside the module (`new Hono()`) and exported
  as `toFetchHandler(app)` from `@openelement/router/hono`, with pages
  registered as `toHonoHandler(createPageHandler(...))`. A direct Hono app (or
  any `.fetch` framework) is accepted as an escape hatch; `httpApp` calls both
  plain handlers and `.fetch` apps as `(request, env, platform)` — there is no
  event-object shape. `httpApp` forwards the host environment and platform in
  development, `oe start`, prerender and the Nitro mount.
- **Adapters, not public framework contracts.** `@openelement/router/hono`
  exposes `toFetchHandler(app)` (framework app → WinterCG handler),
  `toHonoHandler(handler)` (OpenElement handler → Hono route handler, deriving
  the route context from the Hono request) and `createHonoAdapter(handler)` (plain
  WinterCG handler → Hono app for a host Hono router). These adapters and the
  thin wrapper are optional layers: P5 requires them to be removed when the
  engine is replaced or upstream/platform makes the bridge unnecessary, and the
  structural `.fetch` boundary keeps that swap local.

The explicit HTTP entry, page handler and shared Protocol decisions are recorded
in [ADR-0202](./ADR-0202-beta1-http-entry-and-shared-protocol.md); optional
Element/Compiler peers (the only optional peers; no Hono peer metadata remains),
the built-in development listener and the Vite floor are recorded in
[ADR-0203](./ADR-0203-beta1-optional-framework-peers-and-vite-floor.md).

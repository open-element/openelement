# ADR-0205: Beta 3 three-package topology, absorbed Hono and optional Lit renderer

- Status: ACCEPTED
- Date: 2026-12-27

## Context

Beta 2 publishes six packages: `@openelement/element`,
`@openelement/router`, `@openelement/compiler`, `@openelement/protocol`,
`@openelement/create` and `@openelement/ui`. That split leaks
implementation structure into the install surface. An ordinary application
must learn which of Compiler or Protocol it is allowed to import, the
starter has to declare build-time packages that exist only to serve
Element and Router, and every release qualifies six tarballs whose
boundaries users never asked for. CONTRIBUTING requires an ADR for a
change to the set of published packages, the compiler/runtime boundary
and published dependency direction
([CONTRIBUTING](../../CONTRIBUTING.md#when-an-adr-is-required)); this
record is that decision for the Beta 3 line. It accepts the topology
only: it does not authorize publishing Beta 3. The locked specification
([beta3-spec.md](../architecture/beta3-spec.md), Single Source of Truth,
D1-D8) and the [capability migration table](../architecture/beta3-capability-migration.md)
govern the target contract; implementation proceeds by checkpoints
(D8) and the candidate still requires verification before any release.

Two neighbouring decisions are settled together with the topology,
because the package line decides where they live. First, the HTTP
engine: an earlier Beta 3 draft removed Hono and composed the internal
server runtime on a hand-written fetch middleware chain. That rebuilds
routing, middleware and error containment that a mature WinterCG
framework already provides, for no user-visible gain. Second, the
renderer split: Lit-based components and the Lit ecosystem are real
consumer demand, while OpenElement's own compiled Element path carries
the heavier guarantees (compiler-derived islands, Declarative Shadow
DOM, zero-JS static pages). Beta 3 absorbs both instead of retiring
either.

The product core this topology serves: OpenElement supports TSX
itself, not a TSX dialect. It is a TSX-compatible compiler that is
agent friendly, type safe and zero-JS by default. The compiler
decides whether client JS exists at all and which components are
static or live; pages are HTML first, with HTML/CSS/JS back in
their native places. TSX is a bridge: once crossed, the bridge is
removed and the output returns to standard HTML and standard tags.
Beta 3 draws the grammar boundary honestly (D1): pure utility and
stateless logic is unrestricted, while reactive control flow inside a
component body is held to a verifiable subset (`OE-GRAMMAR-*`); it does
not claim arbitrary imperative React code is accepted as-is. The escape
hatch is exactly one API (D2): `defineElement(Comp, options)`.
`definePage`, `defineIslandConfig`, `defineConfig` and `openPipeline`
are deleted outright, with no compatibility debt. Supporting TSX is
not React compatibility: hooks and VDOM are not supported, and the
compiler reports diagnostics pointing to signals instead.
Implementation status in the Beta 3 candidate: `definePage`,
`defineIslandConfig`, `defineConfig` and `openPipeline` are all removed from the
author-facing surface. Direct function pages (`export default function Page`
plus named `head`/`render`/`loader`/`action`/`actions`/`staticPaths`/
`middleware` exports) are the only page authoring form; the direct-page
transform uses the internal `@openelement/router/internal/page` descriptor
helper, which is not an author export. `export const openElement = { ... }` is
the pure-object island sidecar. The old `definePage` class/generated-element
page descriptors and `props`/`error`/`route` projectors are retired with no
compatibility API; error boundaries belong to the `_error.tsx` contract.

## Decision — three public packages

From the Beta 3 line, exactly three packages are published to npm:

| Package | Owns |
| --- | --- |
| `@openelement/element` | Components, reactivity, rendering, the Element native renderer, and the compiler capability carried for consumers (below). |
| `@openelement/router` | File routing, HTTP, forms, middleware, the Vite orchestration, and the renderer adapters (`./lit`, `./lit/hydrate`). |
| `@openelement/create` | Project scaffolding CLI and starter templates. |

Author-facing public entries are exactly: Element `.`, `./html`, `./vite`,
`./package`, `./jsx-runtime`, `./jsx-dev-runtime`, and the types-only
`./css-modules`; Router `.`, `./vite`, `./client`, `./http`, `./middleware`,
`./lit`, `./lit/hydrate`, `./vite/http` (the compiler-free explicit HTTP entry),
and the explicit opt-in Hono adapter `./hono` (the only entry that names Hono
types and never part of the default surface); Create `bin` only, with no
library subpath exports. Entries listed as internal ABI in
`docs/architecture/beta3-capability-migration.md` (generated-code runtime and
transitional subpaths) must remain resolvable for packaged output but are not
author API. The three share one version line and one Node floor:
`engines.node >=22.12.0` in each published manifest and at the
workspace root. The development pin in `.node-version` may move ahead
of the floor; support claims are made against the floor, and
qualification must include a Node 22.12 consumer run, not only the
pinned development version.

## Decision — Compiler and Protocol are private and inlined

`@openelement/compiler` and `@openelement/protocol` become
workspace-private source packages (`private: true`). Their source stays
in the monorepo with single ownership — Protocol rules keep one
implementation, the compiler keeps its semantic core — but neither is
published, and neither may appear as a dependency, peer dependency or
type import in a published tarball.

Delivery is by inlining into the consuming public package: the
compiler capability ships carried by `@openelement/element` (its
`./vite` and `./package` entries), Router consumes the same carried
capability instead of declaring a Compiler peer, and Protocol helpers
and types are inlined into whichever public package emits them, with
public declarations naming only public packages. The closure rule is
the contract, not the mechanism: a packed tarball installed outside
the monorepo must resolve its JavaScript, declarations and generated
code with no `workspace:*` range, no unpublished `@openelement/*`
specifier and no unexported path. Generated code may import only
exported entries of the three public packages. If a future mechanism
(bundling, vendored source, a shared internal chunk) preserves that
closure, it does not need a new ADR; breaking the closure does.

This supersedes the parts of
[ADR-0202](./ADR-0202-beta1-http-entry-and-shared-protocol.md) that make
Protocol a public package and of
[ADR-0203](./ADR-0203-beta1-optional-framework-peers-and-vite-floor.md)
that make Compiler (and Element, for the Native path) optional peers
of Router and a starter `devDependency`. The rest of those records —
the WinterCG HTTP boundary, the explicit HTTP entry, the built-in dev
listener and the Vite floor — stays in force.

## Decision — UI stops publishing

`@openelement/ui` is marked `private: true` and publishes no new
versions from the Beta 3 line. Already-published versions stay on npm
untouched; nothing is unpublished. UI capabilities are migrated or
retired case by case against real consumers (the capability table
tracks each one); no replacement package and no design-system example
is promised by this decision. [ADR-0195](./ADR-0195-ui-constructors.md)
remains the record of the published UI contract for the versions that
exist.

## Decision — two renderers: Element native and optional Lit

Router hosts two renderers side by side, with different weights:

- **Element native** is the first-party, full-weight renderer and the
  default path: compiler-derived live/static analysis, DSD, hydration
  claim and zero-JS static output. It needs no optional peer.
- **Lit** is an optional, lightweight renderer for Lit components and
  the Lit ecosystem. `@openelement/router/lit` and
  `@openelement/router/lit/hydrate` are retained as public subpaths.
  Lit is not required and is not on by default: `lit`,
  `@lit-labs/ssr` and `@lit-labs/ssr-client` stay optional peers,
  loaded only by applications that import those subpaths, and an
  application that never imports them installs and loads none of Lit.

Neither renderer is a fallback for the other, and choosing Lit does
not opt an application out of Router's routing, forms or middleware.
This replaces the earlier "first-party Lit renderer retired" position
recorded in [ADR-0152](./ADR-0152-product-router-and-alpha-convergence.md);
the HTML-first, WinterCG-boundary position of that record is
unchanged.

## Decision — Hono is absorbed inside the WinterCG boundary

Hono is the default HTTP engine inside Router's WinterCG facade, on by
default, wrapped by OpenElement so that it is not exposed to
applications. The public boundary remains WinterCG: generated entries
and the default application surface speak
`(request, next) => Promise<Response>` middleware and
`(request, env?, platform?) => Promise<Response>` handlers, and no
Hono `Context`, `Handler` or other Hono type appears in a default
public signature. Hono stays a regular dependency of
`@openelement/router`; applications do not install, configure or
import it for the default path, and the default `create` templates present
the WinterCG facade, not a Hono application.

Absorption is not removal and not exposure (D6). Zero Hono types leak into
default public signatures, and default generated entries and starter modes do
not install, configure or import Hono: Hono never enters the default
application's `package.json`. One explicit opt-in exception is retained:
`@openelement/router/hono` is the adapter for applications that already own a
Hono app, and the `--http=hono` starter mode is the only template that imports
and declares Hono. The `./hono` subpath is the only public surface naming
Hono types and is never imported by generated entries or default templates.
A plain WinterCG handler or any `.fetch` framework
object remains acceptable where the explicit HTTP entry accepts one,
so the internal engine stays replaceable before 1.0 without changing
the public contract. This carries
forward the internal-default-engine position of ADR-0152, ADR-0202
and ADR-0203 (and the supersession of the optional-peer model in
[ADR-0193](./ADR-0193-hono-peer.md)); it rejects the interim draft
direction of deleting Hono and hand-rolling the internal middleware
chain.

## Consequences

- Install surface shrinks to three names. A new application installs
  Element and Router (Create only to scaffold); there is no Compiler
  or Protocol version to align, and mixed-version guidance for those
  two packages stops applying because they are no longer installed.
- Breaking change for direct importers: code importing
  `@openelement/compiler`, `@openelement/protocol` or
  `@openelement/ui` must move to the public entries that now carry the
  capability, or stay on the Beta 2 line. The public-interface
  snapshot for the three packages is the authority for what moved
  where; the capability migration table records each disposition.
- Release tooling qualifies three tarballs. Publish order, pack
  dry-runs, interface snapshots and release-state rosters cover
  Element, Router and Create only; private packages keep workspace
  version stamps so the shared line stays checkable.
- Inlining makes tarball size and duplicate-code risk OpenElement's
  problem instead of the consumer's: the same Protocol helper may be
  emitted into more than one public package, and identity-sensitive
  helpers must still have one runtime instance per application.
  Packed-consumer checks, not source layout, are the evidence.
- Router always installs Hono, including for pure-fetch consumers
  (the tradeoff already accepted in
  [ADR-0204](./ADR-0204-beta1-lean-release-and-qualification-trust.md)).
  Revisit an optional split only if install weight or pure-fetch
  demand becomes a measured problem.
- Lit consumers keep a supported path, but Lit rendering guarantees
  are Lit's: DSD and hydration behavior through `./lit` follows the
  optional peers' versions, and OpenElement does not promise
  Element-native zero-JS output for Lit-rendered pages.
- Rollback is a topology decision, not a flag: re-publishing Compiler,
  Protocol or UI, removing `./lit`, or re-exposing Hono on any public
  surface needs a new ADR that supersedes this one.

## Verification required before this topology ships

Accepting this ADR does not ship it. Before Beta 3 leaves draft, the
branch must show, on the exact candidate SHA: packed tarballs of the
three packages installed outside the monorepo with typecheck, Vite
build and an independent HTTP request passing on Node 22.12; no
`workspace:*` or unpublished-package reference in packed manifests,
declarations or generated code; `./lit` working with its optional
peers present and absent from an application that does not import it;
the default generated server entry serving through the absorbed Hono
engine behind the WinterCG facade with no Hono type in its public
signature; and the full test, browser and hosted-CI gates required by
CONTRIBUTING. Publishing still needs the same-SHA full qualification
and explicit maintainer approval of ADR-0204; nothing in this record
is a release authorization.

## References

- [Beta 3 locked specification (Single Source of Truth)](../architecture/beta3-spec.md)
- [Beta 3 public API specification](../spec/05-public-api.md)
- [Beta 3 capability migration and ownership](../architecture/beta3-capability-migration.md)
- [ADR-0152: product router and alpha convergence](./ADR-0152-product-router-and-alpha-convergence.md)
- [ADR-0193: Hono peer (superseded)](./ADR-0193-hono-peer.md)
- [ADR-0195: UI constructors](./ADR-0195-ui-constructors.md)
- [ADR-0202: Beta 1 HTTP entry and shared Protocol](./ADR-0202-beta1-http-entry-and-shared-protocol.md)
- [ADR-0203: optional framework peers and Vite floor](./ADR-0203-beta1-optional-framework-peers-and-vite-floor.md)
- [ADR-0204: lean release and qualification trust](./ADR-0204-beta1-lean-release-and-qualification-trust.md)

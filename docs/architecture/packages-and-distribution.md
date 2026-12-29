---
status: superseded
topic: Packages and distribution (Beta 2 baseline)
summary: Historical Beta 2 six-package/two-product baseline; superseded by ADR-0205 (Beta 3 three packages, Node 22.12). Kept as context only.
---

# Packages and distribution

> **Superseded (Beta 3, 2026-12-28).** This document records the **Beta 2
> six-package/two-product baseline** and is kept as historical context only.
> [ADR-0205](../adr/ADR-0205-beta3-three-package-topology.md) supersedes it for
> the Beta 3 line: three public packages (`@openelement/element`,
> `@openelement/router`, `@openelement/create`); compiler and protocol private
> and inlined into Element (`./vite`, `./package`); `@openelement/ui` stops
> publishing; Router declares `@openelement/element` as a runtime dependency;
> Lit stays an optional renderer; Node floor `>=22.12.0`; public `./cli/*`
> subpaths are removed and the Router CLI is guarded by `isMainModule` rather
> than `import.meta.main`. For current package boundaries and public entries use
> ADR-0205, [Beta 3 capability migration](./beta3-capability-migration.md), and
> `docs/release/public-interface-snapshot.json` (author surface) /
> `docs/release/internal-abi-snapshot.json` (internal ABI).
>
> The rest of this file describes Beta 2 as shipped. Names such as
> `@openelement/compiler/package`, `@openelement/protocol`, `@openelement/ui`,
> the six-package roster, `./cli/build`, `./cli/start` and the Node 24.2 floor
> are historical and no longer match the Beta 3 tree.

The Beta 2 repository published six public packages for two core products:

- `@openelement/protocol` — shared contract types both products build on.
- `@openelement/element` — Element.
- `@openelement/compiler` — the Element compiler (semantic core plus Vite integration).
- `@openelement/router` — Router Route Mode, Framework Mode, and the application lifecycle
  tooling. The programmatic entry points are subpath exports: Vite orchestration under
  `./vite`, the Nitro mount under `./nitro-mount`, and exactly two CLI subpaths,
  `./cli/build` and `./cli/start`. The lifecycle commands are not exports — they are
  subcommands of the package's bin, which npm installs under two names (`openelement` and
  the short `oe`), and they are `dev`, `build` and `start`; `preview` is not a fourth
  command, it is `start --mode=preview` (static-only serve, which refuses a build carrying
  a request-time server). `dev` is deliberately bin-only: no application imports a dev
  server, so it has no subpath.
  A Route Mode **install** is the published manifest, not the workspace one. The
  authoritative source for what a tarball installs is the pack split in
  `tools/release/publish-npm.ts` together with each package's own `package.json`;
  this document deliberately does not enumerate `dependencies` or the optional-peer
  set — a hand-copied manifest with no generator and no drift guard rots the moment
  the pack split moves. The conclusion that matters here: host tooling rides as
  optional peers that npm never auto-installs, so a Route Mode install pulls no
  Vite, Element, or Nitro host toolchain.
  `nitro` is deliberately not declared even as an optional peer: applications that deploy
  through `./nitro-mount` install `nitro` themselves (pinned line:
  `tools/release/nitro-compatibility.ts`, Vite 8 compatible).
- `@openelement/create` — thin consumer scaffolding.
- `@openelement/ui` — experimental UI primitives, maintained in this repository outside the
  1.0 stable promise.

The source repository is a pnpm workspace: one root `package.json` is the workspace authority, `pnpm-workspace.yaml` declares membership, and a single `pnpm-lock.yaml` pins the dependency graph. Development, testing, and building run on Node with pnpm — `.node-version` pins the development line, the Beta 2 packed packages declared `node >=24.2` (Beta 3 publishes `>=22.12.0`), scripts are driven through pnpm and the `vp` task entry (`vp run --no-cache --fail-if-no-match --filter <pkg> <task>`), and tests run on vitest. Published npm tarballs must install in disposable projects outside the monorepo, resolve standard exports and declarations, and remain free of workspace aliases, private source paths, and unintended server/browser dependency leakage.

The workspace typechecks with the classic TypeScript 6.0.3 `tsc` CLI. The
Element compiler and other AST consumers use the compiler API from that same
dependency. Published Router and Compiler packages use the npm alias
`npm:@typescript/typescript6@>=6.0.2` to preserve the compiler API.
The standalone TypeScript 7 shadow experiment is retired. Before
adopting a new checker, qualify type checking, declaration emit and composite
builds in fresh installations of the published-form tarballs against the
current TypeScript baseline.

The six framework source manifests must share one version. Published
dependency and peer ranges use inclusive minimums, including internal
edges. Installed versions can differ. The published-minimums policy governs mixed
installation checks. Release tooling may publish a selected subset of that line
(`publish:npm --packages`). "Per-package" therefore means selection inside the
shared version line, never independent SemVer, and package count does not
change the two-product model. From the 1.0 line onward the prerelease is the
shipping line: it publishes onto npm `latest`, and the `alpha` channel tag is
kept as a re-pointed alias (the internal release procedure, not published —
"Public 1.0 prerelease baseline"). Pre-1.0 candidates use `alpha` only and never move
`latest` onto a prerelease.

## Export contracts

| Contract | Consumers and compatibility |
| --- | --- |
| Author API | Applications, libraries and integrations import the supported entries in the API reference, such as `@openelement/router`, `@openelement/router/vite` and `@openelement/compiler/package`. Each package manifest declares the resolvable subpaths. |
| Cross-package internals | Framework packages on the same version line use internal exports to share implementation. For example, Router build tooling resolves Node package scope through `@openelement/compiler/internal/package-identity`. Router's Native scanners read the TypeScript compiler API through `@openelement/compiler/internal/typescript` and its Native style passes read PostCSS through `@openelement/compiler/internal/postcss`, so only the Compiler declares TypeScript and PostCSS. These entries can change with the framework implementation. |
| Frozen generated ABI | Precompiled components use the package manifest schema, component identity and entry phases, resolved styles, and runtime version contract in [ADR-0186](../adr/ADR-0186-component-abi-metadata-and-version-range.md). Generated code can import runtime subpaths under `./internal/` for npm resolution. The ABI guarantee applies to the documented artifact contract and its version checks. |

## Precompiled component packages

A component library publishes a **precompiled** component package: compiled ESM
component modules, a `componentManifest` on its existing `./manifest` module, CSS
assets and emitted declarations, consumed by an application build through the
frozen ABI metadata contract (ADR-0186). The supported producer is the
programmatic, Node-only `@openelement/compiler/package` subpath
(`buildComponentPackage`, ADR-0187): it stages the publish root from the
library's own authored inputs — the `exports` map is the component identity,
typed `src/*.tsx` modules are compiled by the same recipe lane the build plugins
use, side-effect `.css` imports declare sheets, declarations are emitted from
the typed TSX — and self-checks the staged tree with the shipped consumer
validator before an atomic publish of the staging directory. Packing and
publishing stay npm's job; the producer adds no bundler, registry, linker or
second compiler.

## Generated component manifests

A UI module under `packages/ui/src/open-<name>.tsx` is published through its
matching `./open-<name>` subpath. The manifest generator uses that export to
supply the compiler with an explicit generated custom-element site. It rejects
unadmitted component modules before emitting metadata. The generated package
manifest and standard Custom Elements Manifest have separate reproducibility
checks. [Runtime qualification](./compiler-and-element-runtime.md#qualification)

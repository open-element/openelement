# ADR-0187: The supported producer entry for precompiled component packages

- Status: **ACCEPTED / AMENDED** (A18-04 I1, 2026-11-30: the Alpha18 Round 7 task directive assigns the formal producer build entry; this record carries the public contract that entry adds and claims no release, publication, registry or distribution guarantee) (Update 2026-12-01: AMENDED — A18-04 I2 delivered stock-Router discovery/validation of package components and I6 retired the fixture app's hand-written host adapter to the independent harness; this record's producer contract is unchanged.)
- Date: 2026-11-30
- Owner authorization: Alpha18 Round 7, task A18-04 increment I1 (component package productization), implemented on `alpha18/component-packages`; the record is integrated by the Lead's lane. It records one public compiler subpath and its staging contract only.
- Amends: nothing.
- Number: 0187. ADR-0186 remains the frozen consumer-side package-boundary contract; this record adds the producer side that fills it.
- Related: [ADR-0186](./ADR-0186-component-abi-metadata-and-version-range.md) (the frozen `componentManifest`/entry contract and the consumer validator this producer calls), [ADR-0185](./ADR-0185-cross-module-function-component-recipes.md) (the recipe lane the producer reuses), [ADR-0177](./ADR-0177-internal-artifact-resolution-subpaths.md) (internal artifact subpaths), [Packages and distribution](../architecture/packages-and-distribution.md), [Compiler IR and ABI boundary](../architecture/compiler-ir-and-abi-boundary.md).

## Context

ADR-0186 accepted the build-time package-boundary contract and stated explicitly what was **accepted, not delivered**: "A supported in-tree package build/publish toolchain: staging is fixture-local (`tests/fixtures/abi-package/build-fixture.ts`), and a package build must copy the compiler's returned `entryName`/`classCandidates` verbatim." The Alpha17 fixture proves the consumer boundary with a **hand stager**: a script-local `COMPONENTS` table names each source file, export, module subpath, sheet and hand-written declaration; the fixture writes the published `package.json` by hand; declarations are authored `.d.ts` files. That is exactly the shape a library author cannot be asked to maintain, and it duplicates the compiler's own facts.

The Round 6 producer audit (`reports/alpha18-r6-lane-a-a18-04-producer-audit.md`) established, with in-process measurements, that a producer can be built by **reusing the existing compiler lane, the existing `componentManifest` schema/validator and the existing package `exports`/`files` channel** — no second build system, no registry, no linker or partial compilation. This record fixes the one additive public surface that reuse needs: a programmatic producer entry in `@openelement/compiler`.

## Decision

**D-1. One additive public compiler subpath: `@openelement/compiler/package`.** It exposes a synchronous, Node-only build entry from `packages/compiler/src/package.ts`:

```ts
import { buildComponentPackage } from '@openelement/compiler/package';

const built = buildComponentPackage({
  root: process.cwd(),     // component-library root (the authored package.json)
  outDir: 'dist-package',  // staged publish root, recreated atomically
  tsconfig: undefined,     // optional author tsconfig; defaults to ./tsconfig.json
});
// built: { packageRoot, packageJson, componentManifest, files[], modules[] }
```

No bin, no router subcommand, no Vite/rolldown inside the producer. The producer **stages**; packing and publishing stay npm's job (`npm publish ./dist-package`). Every compiler function it calls (`analyzeGeneratedComponentModule`, `compileGeneratedRecipeModuleIfAdmitted`, `readComponentManifest`, `witnessComponentEntry`) is already on the compiler facade; only the producer entry itself is new.

**D-2. The source `package.json` `exports` map IS the component identity rule.** A component module is `"./<subpath>": "./src/<subpath>.tsx"` (the root `"."` is allowed only for `./src/index.tsx`); the published identity is the package specifier plus the named export, exactly ADR-0186 D-3. The protocol-reserved `./manifest` export cannot be an authored component export and fails closed. There is no per-component table, no `COMPONENTS` registry, no second metadata document, and no sidecar format. Non-string targets, non-`.tsx` targets, targets outside `src/`, targets whose stem disagrees with the subpath, duplicate sources and an empty component set fail closed.

**D-3. Compilation is the existing lane, byte-for-byte.** Each discovered module goes through `analyzeGeneratedComponentModule` + `compileGeneratedRecipeModuleIfAdmitted` (the same entry the Vite plugin calls) and the emitted `compiled.code` is copied to `dist/<subpath>.js` with one trailing newline. The producer never re-emits, bundles, tree-shakes, aliases or rewrites the runtime bytes. Manifest rows copy `components[].entryName` and `classCandidates` from the lane's return value verbatim; `phases` is exactly `mount/claim/ssr`; `source` is the package-relative `<file>#<export>` label.

**D-4. The authored CSS carrier is a side-effect `.css` import.** Within a component module, `import './leaf.css';` declares a sheet. The producer resolves it under `<root>/src/`, publishes it byte-for-byte at `styles/<rel-to-src>` and declares `./styles/<rel-to-src>` in the row's `styles`. The row records the first occurrence of each sheet in authored import order so the Router can preserve the cascade in document links and adopted stylesheets. The generated `exports` includes both `./<rel-to-src>` and `./styles/<rel-to-src>`. A key that would point to two distinct resources fails with `OE_COMPONENT_PACKAGE_BUILD_STYLE_INVALID`, as do binding/default/dynamic CSS imports, sheets that escape `src/`, missing sheets and re-exported sheets.

Each sheet can use data URLs, fragment references, site-root URLs supplied by the host and remote URLs. The producer reports `OE_COMPONENT_PACKAGE_BUILD_STYLE_INVALID` for package-relative or filesystem references inside a sheet, including `@import`, `url()` and string-based image URLs. Authors can declare another local stylesheet with a side-effect import in the component module. Router's existing stylesheet pipeline owns asset emission.

**D-5. Types are emitted, not authored.** Declaration emit uses the compiler package's pinned `typescript` (6.0.3) via `ts.createProgram` with `declaration`/`emitDeclarationOnly`, honouring an author `tsconfig.json` when present and synthesizing the author contract defaults otherwise (`ES2022`/`ESNext`/`bundler`, `react-jsx` with `jsxImportSource: "@openelement/element"`). The program injects one virtual ambient `declare module '*.css';`, strips authored `.css` imports from emitted declarations, rewrites relative `.ts`/`.tsx` specifiers to `.js` (AST-located transforms, never a blind regex) and maps the emitted tree under `dist/`, mirroring `src/`. The published manifest declaration imports `ComponentManifest` from `@openelement/protocol/manifest`; the generated package declares exact `@openelement/element` and `@openelement/protocol` peers (one version line), so a consumer needs no extra protocol pin policy.

**D-6. The published `package.json` is generated and validated, never the source manifest.** Only an allowlist of source identity fields (`name`, `version`, `description`, `license`, `repository`, `homepage`, `author`, `keywords`, `engines`) is carried through, plus `type: module`, the generated component/sheet `exports` and the protocol-reserved `./manifest` export, `files: ["dist", "styles"]`, `sideEffects: ["**/*.css"]`, exact element/protocol peers and the source `dependencies` (minus `@openelement/*`). `private`, `scripts`, `devDependencies` and the authored `.tsx` export targets never leak. The staged tree is then checked for raw `.ts`/`.tsx`, missing `exports`/`files`/manifest targets, machine paths and backslashes.

**D-7. The producer self-checks with the shipped consumer validator, and publishes atomically.** Before the staging directory replaces the previous output, every row is witnessed by `witnessComponentEntry` and the document is read by `readComponentManifest` — one implementation, two call sites (producer at build time, consumer host at consumer build time). The entry witness reads the actual staged module bytes, while manifest validation checks the in-memory document against the staged tree and package facts rather than reading the staged manifest JSON. A failure is wrapped as one coded producer diagnostic with the validator's cause preserved, and no partial output is left behind (staging is renamed into place only after validation).

**D-8. Producer diagnostics are a host-owned code family.** `COMPONENT_PACKAGE_BUILD_DIAGNOSTIC` (`OE_COMPONENT_PACKAGE_BUILD_*`) covers source-manifest invalidity, unreadable/refused modules, unresolved runtime installs, unsupported relative runtime imports, undeclared dependencies, invalid style carriers, declaration emit/closure failures, manifest rejection by the shipped validator, staging-guard violations and non-atomic output. A compiler refusal inside an authored module (`OEIR_…`/`OEC…`) is **not** wrapped: it reaches the caller unchanged with its authored span.

**D-9. v1 is deliberately a leaf-module generation.** Relative value imports inside component modules fail closed (a package module is self-contained; shipping a module graph would be the linker/partial-compilation shape the scope freeze forbids); type-only relative imports are supported and their declaration closure ships. Multiple components in one module are supported (one row each, sharing the module's compiled bytes, class candidates and styles). No bundler, no source maps, no minification, no composition depth increase, no runtime registry, no publication/registry/signing/provenance/publish-command mechanism, no consumer discovery.

## Consequences

Positive: a component library can be packaged by one supported, programmatic entry that uses the same compiler the build plugins use and the same frozen consumer contract; the hand stager's table, hand declarations and hand-written published manifest are replaced by facts the compiler already produces; the produced tarball is exercised end-to-end by the existing independent ABI harness (`C2/C3 summary: 17 PASS, 25/25 C3 rows PASS, 1 extra row(s) PASS, 0 UNRUN, 0 FAIL`), so producer staging and consumer validation are qualified against one another.

Negative and limits: the exact element pin means repack per element release (ADR-0186 D-6, accepted); relative runtime helpers are refused in v1, so a library that shares runtime code between modules must inline it or wait for a future module-closure generation (flagged as an A18-06 dependency risk); the declaration transform surface (CSS strip, `.ts`→`.js` rewrite) is machine-emitted-text handling that must be re-checked when the pinned TypeScript moves; and this record adds a public subpath, so the interface snapshot, packed payload and agent-facing docs move with it.

## Evidence

- Producer unit suite (`packages/compiler/__tests__/component-package-build/`): emitted file set, checkpoint that `dist/<mod>.js` is the lane's `code` verbatim, rows from lane facts, frozen-entry witness on staged bytes, generated-manifest formatting pin (the C3 text-mutator shape), sheet bytes/exports, emitted declarations (CSS strip, `.js` rewrite, helper closure, author-tsconfig and synthesized-defaults paths), generated `package.json`, staged-tree guards (machine path/backslash/stale entry/raw TS), determinism, and the coded failure rows.
- The existing independent harness consumes the producer-built tarball (`tests/fixtures/abi-package/build-fixture.ts` now calls `buildComponentPackage`): 25/25 C3 rows, including the manifest/witness mismatch rows, still fail closed through the shipped validator.
- `@openelement/tools-repo#component-package:build:check` wires the unit suite into the release gate beside `component-abi:check`.

## What this record does not prove

Stock-Router discovery of package components (the fixture app still owns its host adapter; PR-08 remains the consumer lane's closure condition) (Update 2026-12-01: delivered by A18-04 I2 — the stock Router discovers, validates and answers the package facts itself, and I6 retired the fixture app's host adapter to harness-only; see [ADR-0186 § Delivered surface amendment (2026-12-01)](./ADR-0186-component-abi-metadata-and-version-range.md#delivered-surface-amendment-2026-12-01)). What it does not prove is unchanged: publication/registry/signing/provenance, package SemVer or dependency policy, automatic multi-root class-candidate attribution, multi-engine or third-party-package qualification beyond the one fixture library, and any HMR/dev guarantee. It also adds no ABI generation: `schemaVersion`/`abiVersion`/`runtime.version` matching stays exactly ADR-0186's.

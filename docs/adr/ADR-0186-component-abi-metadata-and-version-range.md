# ADR-0186: ABI metadata and version range for precompiled component packages

- Status: **ACCEPTED / AMENDED** (C6, 2026-11-29: the D-8 gate is closed — the clean-SHA harness at `64f9a859d` covers the three claim rows `team-pr3/lead-rulings.md` #3 requires in addition to C2/C3/C4; the delivered union tree was re-recorded at the integration tip `c725c9b1a` by full qualification [run 46220262578](https://github.com/open-element/openelement/actions/runs/46220262578) — 25/25 C3 rows — see [Gate status](#gate-status-c6-2026-11-29) and the integration-tip re-record below) (Update 2026-12-01: AMENDED by the A18-04 component-package productization lane — I1 delivered the supported producer entry (ADR-0187), I2 delivered stock-Router discovery/validation of package components, and I6 retired the fixture app's hand-written host adapter; see [Delivered surface amendment (2026-12-01)](#delivered-surface-amendment-2026-12-01).)
- Date: 2026-11-29
- Owner authorization: the C6 round closes the D-8 gate under `team-pr3/lead-rulings.md` #3's then-condition (all three claim rows recorded at one clean commit) and accepts this record. This is the PR3 decision carrier of the three-PR Alpha17 delivery (PR1 #1824, PR2 ADR-0185, PR3 this record); acceptance claims the build-time package-boundary contract below — not a publication, registry, milestone, gate or release.
- Amends: nothing.
- Number: 0186. ADR-0184 is owned by PR #1824 in the integration worktree (`.codex-alpha17/integration`) and ADR-0185 by PR2; renumber only if those change.
- Related: [ADR-0185](./ADR-0185-cross-module-function-component-recipes.md) (the in-build recipe lane, deliberately internal and unfrozen); [ADR-0174](./ADR-0174-generated-code-runtime-and-compatibility.md) (narrow generated-module ABI; distribution schema/version ranges left unselected); [ADR-0181](./ADR-0181-generated-element-ssr-and-retention.md) (generated-element retention/style channel); [ADR-0182](https://github.com/open-element/openelement/blob/2cce0ab1ba90ddffd52e115f68d7d443440bf103/docs/adr/ADR-0182-function-component-capability-api.md); [ADR-0177](./ADR-0177-internal-artifact-resolution-subpaths.md) (the closed leaf-runtime subpath, no stability promise); [TSX author contract](../architecture/tsx-author-candidate-contract.md) (TSX-21; the metadata format/version policy that row left OPEN is decided here — the contract matrix cell stays lead-owned and is not edited by this record); [Compiler IR and ABI boundary](../architecture/compiler-ir-and-abi-boundary.md) §7.1/§16; [Packages and distribution](../architecture/packages-and-distribution.md) (one version line); [Product model](../architecture/product-model.md) (Alpha17 owns precompiled consumers).

## Context

**1. The contract defers exactly this decision to PR3.** TSX-21 requires a tarball that supplies chosen server/client entries, declarations and relocatable CSS, consumed by a fresh application with no library TSX and no workspace alias, with ABI mismatch, duplicate runtimes, missing types/CSS and server chunks in client graphs failing closed — and records "OPEN: metadata format and version ranges; this evidence starts before ABI freeze" (`tsx-author-candidate-contract.md:406-412`). Alpha17 qualifies "cross-module component recipes and the frozen precompiled ABI" (`:421-424`); the Compiler IR/ABI boundary lists the final ABI field set and cross-module recipe distribution as Alpha17 work constrained by packed-consumer evidence (`compiler-ir-and-abi-boundary.md:247-258`, `:469-470`).

**2. PR2 qualified the lane but froze nothing.** ADR-0185 shipped the in-build recipe lane: a host-marked module compiles to a content-only leaf plus one frozen compiler-private entry per admitted named function-component export, and a parent island imports that entry and calls the same mount/claim/SSR phases (ADR-0185 D-2/D-4). Its D-7 says explicitly that the emitted entry is a compiler-private inter-module contract, that no `COMPILED_MODULE_ABI_VERSION` is frozen, that no metadata/version range is declared, and that PR3 "may revise, rename or replace this internal entry behind its version metadata" (ADR-0185:34).

**3. What ships today is smaller than the decision prose.** The shipped entry is `Object.freeze({ mount, claim, ssr, source })` with unconditional phases; there is no `setup`, `classCandidates` or `styles` member, no version field and no version constant anywhere in generated modules (PR2 reports `b2-report.md:9`, `:55`; the compiler fails closed unless all three phase functions exist, `recipe-module.ts:433-448`). Style and class facts are returned out of band at compile time only; the compiled-artifact readers that would have queried shipped bytes for them are retired in the union tree (PR #1824 removed `compiled-artifact-style-requests.ts` and the readers keyed on `__partProgram`), so a shipped recipe module carries no recoverable style/class facts — for a package the facts must be declared as `componentManifest` metadata (D-5).

**4. A package channel exists but cannot carry components.** Packages already ship a compiled `./manifest` module that the consumer build loads with anchored, compiled-JS rules, and the existing manifest type records CE declarations only (`island-scanner.ts:1616-1722`, `:1739-1803`; `packages/protocol/src/manifest.ts:129-138`). A recipe-only package is classified invalid because the loader requires `declarations` (`island-scanner.ts:1661-1668`).

**5. The gap is a build-graph compatibility contract, not a runtime feature.** A consumer build must be able to decide, before emitting a static import, whether a precompiled component entry was compiled for the ABI and runtime it will run on, and what it must deliver alongside it (styles/candidates). ADR-0174 requires incompatible generated ABI and mixed artifacts to be rejected early with actionable package/component, expected/actual and source diagnostics (ADR-0174:63-66), while leaving "the distribution schema/version ranges unselected" (ADR-0174:78-79). This record selects them for the first frozen generation.

## Decision

**D-1. Freeze the package-boundary contract, not the lane's internals.** The frozen ABI is (a) the package metadata schema below and (b) the consumer-facing interop surface: component identity, the declared entry export, the three phase members with their signatures and return contracts, the content-only module invariant, and the one-static-import form. The PR2 lane's byte layout, wrapper names (`__oe_recipeClaim_<Name>`), generated module-local phase names, alias scheme, `source` label (its format is internal and may change; the frozen entry must still carry a non-empty `source` string literal and the consumer witnesses its presence, D-7), refusal mechanics and host-option shapes remain internal and may change within a generation (ADR-0185 D-7). Component internals, style bytes and token values are not part of this ABI.

**D-2. Metadata rides the existing package manifest channel.** A package's `./manifest` module may export one additional value, `componentManifest`, alongside its existing `manifest` (CE declarations). The published form is compiled JS, as the existing channel already requires for TS under `node_modules`. The schema types and constants live in `@openelement/protocol/manifest` as additive symbols; no new export subpath, no new loading convention and no second metadata registry are introduced. The document carries `schemaVersion`, `abiVersion`, `packageName`, `packageVersion`, the exact runtime pin (`runtime: { package: '@openelement/element', version }`), and `components[]` rows of `{ module, export, entry, phases, source?, styles?, classCandidates? }`. The package build generates it from the compiler's own return values (`components[].entryName`, `classCandidates`) plus its declared style list; it is never hand-maintained per component.

**D-3. Identity is the published module specifier plus the named export.** A component row names `module` (the published package specifier that resolves to the compiled module) and `export` (the named function-component export); the frozen identity is `<module>#<export>`. The consumer imports the declared `entry` (the compiler's `entryName`, echoed into metadata) and must never re-derive it from a naming convention. The emitted import keeps the authored specifier and is one static named import per identity.

**D-4. ABI v1 freezes exactly three phases.** `mount(scope, props, host)`, `claim(scope, props, host, parent, start) → [adoptedNodes, continuationNode]` and `ssr(props, host)` with the ownership rules of ADR-0185 D-4: the parent creates the child scope and owns composition; the callee's claim seeds/restores its own module cursor and activation queue, drains its own range and returns the continuation, and the parent never adopts callee state; SSR is synchronous, content-only bytes with no host tag, DSD template, stylesheet link or shell byte. The entry is `Object.freeze`d and a recipe module imports only the closed leaf-runtime subpath; it never imports the shell, never registers a custom element and has no default export or descriptor. `source` is diagnostic-only. Adding a phase member, including the planned `setup`, changes consumer-visible semantics and therefore requires a new ABI generation, not an additive field.

**D-5. Style and class facts are declared metadata, not entry fields.** Because the shipped entry carries neither and shipped bytes cannot be queried for them, `componentManifest` declares `styles` (package-relative `.css` specifiers that must ship in the tarball) and `classCandidates` (static tokens for the consumer's utility scan). The consuming root's kind decides the sheet scope (light root → document sheet, shadow root → component sheet), reusing ADR-0185 D-5's attribution rule. The declaration channel is frozen; the values, the sheet bytes and any automatic multi-root candidate attribution are not.

**D-6. Version policy: three independent exact numbers, no ranges in v1.** `schemaVersion` (document format), `abiVersion` (emitted entry/phase contract) and `runtime.version` (the exact `@openelement/element` the bytes were compiled against) are each matched exactly; the consumer supports one generation (`{1}` / `COMPONENT_ABI_VERSION`). Build identity stays a separate check; it is not a field of this metadata. Exactness is chosen because the repository already ships one version line, because ADR-0174 left ranges unselected pending consumer-backed evidence, because an exact pin subsumes the closed leaf-runtime helper surface (which carries no stability promise), because alpha prerelease range semantics cannot be verified here, and because the failure costs are asymmetric: a false mismatch costs a rebuild, a false match ships a runtime break. Compatible changes within a generation: new rows, ignored unknown optional fields, style bytes/token values, package exports additions, package versions, component internals, additive diagnostics. Incompatible (new generation): phase members/signatures/return contracts, claim cursor ownership, the content-only invariant, identity semantics, the import form, the entry naming or artifact format, the meaning of the runtime pin, and any required metadata field change (that one bumps `schemaVersion`). A successor record with a measured pair matrix may add an optional range field; until then this record deliberately does not promise one.

**D-7. Mismatch detection is build-time, host-side and fail closed.** The consumer host resolves the specifier, reads `componentManifest`, resolves the installed element version, validates the exact checks, witnesses the declared entry in the resolved compiled module's static text as the frozen ABI v1 shape — an exported `const` bound to exactly `Object.freeze({ ... })`, whose members are exactly the declared phases plus the `source` label and whose phase values each name a statically decidable module-scope function (the `source` label's format stays internal; only its presence and non-empty string-literal form are witnessed); it resolves every declared style specifier, and only then answers the existing `generatedComponentModule` host capability; the compiler lane then applies its existing checks and emits the import. Any failure produces one coded diagnostic and no emitted module. New code identities: a compiler-owned `COMPONENT_ABI_DIAGNOSTIC` family (`OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID`, `_SCHEMA_UNSUPPORTED`, `_ABI_UNSUPPORTED`, `_RUNTIME_MISMATCH`, `_PHASE_UNSUPPORTED`, `_ENTRY_MISSING`, `_ENTRY_SHAPE`), a host-owned `PackageComponentErrorCode` (`OE_PACKAGE_COMPONENT_MANIFEST_MISSING`, `_STYLES_MISSING`), and the existing client-build family gains the cross-package-root duplicate (`OE_CLIENT_BUILD_ELEMENT_RUNTIME_DUPLICATE_COPY`). The artifact witness additionally refuses the three tamper shapes the delivered hardening added, all `_ENTRY_SHAPE`: a module-scope binding that shadows `Object`, or any write to `Object`/`Object.freeze` that could replace the intrinsic wrapper; a mutable entry binding, or a phase target the module text reassigns or binds with `let`/`var` (only an exported `const` and immutable module-scope function values can prove the frozen shape); and an unresolved property-access phase target such as `mount: phases.mount`. Diagnostic precedence: `_ENTRY_MISSING` is reported for an absent exported declaration, a `const` initializer that is not statically an object literal, or a declared phase absent from the frozen member set; `_ENTRY_SHAPE` is reported for every present-but-wrong shape — the binding kind is checked before the initializer, so a `let`/`var` entry whose value is not an object literal reports `_ENTRY_SHAPE`, not `_ENTRY_MISSING` — including a non-`const` binding, a plain/unfrozen or shadowed/writable wrapper, a duplicate/extra/non-static member, a non-callable/reassigned/property-access phase target, and a missing or non-literal `source` label. Missing metadata and non-admitted exports keep the existing lane codes. The existing #1544 grouping guards and browser entry boundary keep duplicate/other-chunk layouts and server-only client graphs failing closed; no new runtime registry, dynamic import, serialized handle or browser-side version check is introduced.

**D-8. The freeze is gated by evidence, not by this record.** This record could change to ACCEPTED and declare the v1 constants only after C2 (independent package fixture: tarball, fresh app, no library TSX, no workspace alias), C3 (mismatch matrix rows with green-control discrimination) and C4 (TSX-21 row stating which contract half it exercised) are recorded as five-field evidence at one commit, and only with the claim evidence `team-pr3/lead-rulings.md` #3 additionally requires (claim-then-update, disconnect/reconnect, claim-failure rollback). The gate was closed in C6 at a clean commit with the three claim rows recorded, so this record is ACCEPTED; no "frozen" wording lands in runbooks or the contract matrix, and no publication, registry or distribution guarantee is claimed. The freeze includes a contract test that pins the four-member entry, the three phase signatures, the content-only invariant, the document shape and the constants, so an accidental emitter change fails unless a generation is bumped deliberately (landed in C5: `packages/compiler/__tests__/semantic-ir/generated-element.component-abi-freeze.test.ts`).

## Gate status (C6, 2026-11-29)

**The D-8 gate is closed and this record is ACCEPTED. What is accepted is the build-time package-boundary contract below, qualified by fixture evidence only.**

**C6 acceptance evidence (five-field, re-run at a clean commit at `64f9a859d`; historical — the integration-tip re-record below is the current evidence).** Fresh worktree `.codex-alpha17/pr3-final2`, detached at the cited SHA; `pnpm install --frozen-lockfile` and `pnpm --dir tools/release run pack:dry-run` ran before the harness; `git status --porcelain` was empty before and after the run (only git-ignored packed tarballs are written, and the evidence JSON records `dirtyFiles: []`).

| Field | Record |
| --- | --- |
| commit | `64f9a859da1e871dc3a758a4bfd88faf259b4e2b` |
| status | clean (`git status --porcelain` empty) in `.codex-alpha17/pr3-final2` at the cited commit, recorded in the evidence JSON (`commit`, `worktree`, `dirtyFiles: []`) |
| command | `node tests/fixtures/abi-package/run-consumer.ts --evidence <evidence-dir>/c6-clean-evidence.json`, cwd the clean worktree at the commit above |
| result | exit 0; `C2/C3 summary: 17 PASS, 17/17 C3 rows PASS, 1 extra row(s) PASS, 0 UNRUN, 0 FAIL`; Chromium `147.0.7727.15` (Playwright LOCAL), Node `v24.18.0` |
| provenance | LOCAL clean worktree at the cited commit (evidence JSON and run log held outside the repository) |

Evidence file `team-pr3/c6-clean-evidence.json` (sha256 `4fc561fbeb4944c5ae27892361961158bfbab64af0b0a8bcf6e43e21b7034822`): 17 checks PASS, 17/17 C3 rows PASS, 1 extra row PASS, `failures: []`, the two new claim-lifetime rows present. The run re-executes the C2 fixture/fresh-app/build/types/CSS/runtime checks, the whole C3 matrix and the C4 TSX-21 row. Packed digests reproduce C5 exactly — element `e8036dfac786…`, protocol `9f52e695dc8d…`, compiler `c91313fefbfe…`, fixture `@acme/leaf-kit` `94df1ccd1161…`.

**Gate met: `lead-rulings.md` #3's three claim rows are all covered at the evidence commit.**

| Required row | Status |
| --- | --- |
| claim-then-update on a claimed projection | **covered by C3-16** (`tests/fixtures/abi-package/run-consumer.ts:878`): the packaged entry renders SSR bytes from a reactive prop and claims them through its frozen `claim` (`parent`, `start`); the later write produces exactly one `characterData` mutation on the claimed text node with stable node identity, no second projection/region/adoption and the updated text (`run-consumer.ts:1175`). |
| disconnect/reconnect retention | **covered by C3-17** (`run-consumer.ts:911`): the claimed region is detached, the signal is written while detached (the scope and its write subscription stay live — no dispose/unsubscribe and no new projection), the same node tree is re-inserted, a post-reattach write updates it again, and `dispose(true)` runs the cleanup exactly once — the idempotent second dispose runs none (`run-consumer.ts:1224`). |
| claim-failure rollback | **covered by C3-13** (unchanged: corrupted marker → `OEIR_LEAF_CLAIM_MISMATCH`; borrowed DOM untouched; retry reports the same code; correct re-claim recovers). |

Also green at C6 (historical; the integration-tip record below states the current counts): the freeze pin test (6 tests; injecting an extra `setup` entry member fails 2, restored bytes identical), wired as `@openelement/tools-repo#component-abi:check` into `tools/repo` `gate:release`; the validator suite (24 at C6; 40 at the integration tip); the cross-module compiler suite (34 at C6; 35 at the integration tip); tsc on protocol/compiler/router (3× exit 0); `interface:snapshot` (6 packages, regenerated for the union surface).

What this acceptance records as landed: `packages/protocol/src/manifest.ts` (schema types + `COMPONENT_MANIFEST_SCHEMA_VERSION`/`COMPONENT_ABI_VERSION`), the compiler validator/artifact witness (`.../component-package.ts`) and its additive facade export, the router host/duplicate-copy code families and guards, the fixture package + fresh consumer app + harness (`tests/fixtures/abi-package/`), this record, and the C5 freeze pin test + release-gate member.

What is deliberately not landed (Update 2026-12-01: the producer half is delivered — `@openelement/compiler/package` per ADR-0187; staging is now a thin producer wrapper; publication/registry/range remain not landed): a supported in-tree packaging/publishing pipeline (staging is fixture-local, `tests/fixtures/abi-package/build-fixture.ts`; a package build must copy the compiler's returned `entryName`/`classCandidates` verbatim), stock router auto-discovery of package components (the consumer host adapter supplies the facts; only the duplicate-runtime guard is mounted in the production client build) (Update 2026-12-01: delivered by A18-04 I2 — the stock Router resolves, validates and absorbs the package I/O itself; the fixture app no longer supplies an adapter, see [Delivered surface amendment (2026-12-01)](#delivered-surface-amendment-2026-12-01)), any range/multi-generation support, and any registry/signing/provenance mechanism.

## Integration-tip re-record (2026-11-29 — pre-closure tip `c725c9b1a`)

The C6 gate status above is the historical acceptance record at `64f9a859d`; it predates the delivered witness hardening (D-7's three tamper refusals) and the four end-to-end rows C3-18…C3-21. The delivered union tree was re-recorded by the full-qualification dispatch at the integration tip, which also runs the independent tarball harness as a CI step. Five fields:

| Field | Record |
| --- | --- |
| commit | `c725c9b1aaee1a2e65fd3bacc9787c46bcfc2a4a` |
| status | fresh checkout at the cited commit in GitHub Actions; the `sha-guard` job binds the dispatch to that SHA (`full_qualification=true`, `expected_sha=c725c9b1a…`, a mismatch fails closed) and every job checks out `github.sha`; qualification writes only git-ignored outputs (`packages/*/*.tgz`, `.tmp/`), so the tracked tree stays at the cited commit, and the harness asserts the packed tarballs postdate the checkout (`Packed tarball freshness: 3 artifact(s) written after HEAD c725c9b1aaee`) |
| command | `gh workflow run "AutoFlow CI" -f full_qualification=true -f expected_sha=c725c9b1aaee…`; ABI step: `vp run --no-cache --fail-if-no-match --filter @openelement/tools-repo component-abi:consumer:check` (runs `node tests/fixtures/abi-package/run-consumer.ts --evidence .tmp/component-abi-evidence.json`) |
| result | run conclusion success, **13/13 job instances success**; harness `C2/C3 summary: 17 PASS, 25/25 C3 rows PASS, 1 extra row(s) PASS, 0 UNRUN, 0 FAIL`; validator suite 43 tests and freeze pin 6 tests green in the `test` job; Chromium `147.0.7727.15` (Playwright LOCAL), Node `v24.18.0`; fixture tarball sha256 `94df1ccd11613894…` (matches the C6 fixture digest prefix) |
| provenance | [AutoFlow CI run 46220262578](https://github.com/open-element/openelement/actions/runs/46220262578) (`workflow_dispatch`, `codex/alpha17-integration`); ABI step in [job 141213158835](https://github.com/open-element/openelement/actions/runs/46220262578/job/141213158835) (`packed-consumer-matrix (ubuntu-24.04)`), validator/pin in [job 141213158838](https://github.com/open-element/openelement/actions/runs/46220262578/job/141213158838) (`test`). The harness writes `.tmp/component-abi-evidence.json` (git-ignored, not uploaded), so the job log is the durable record. |

This record re-executes the C2 fixture/fresh-app/build/types/CSS/runtime checks, the whole 25-row C3 matrix (including C3-18…C3-21) and the C4 TSX-21 row. It was evidence-current for the union tree before the release-closure walker/ABI hardening; the release-candidate re-record below supersedes it, and the C6 record above remains the historical gate-closing record.

## Release-candidate re-record (2026-11-29, `1.0.0-alpha.17`)

The release-closure round hardened the walker and the entry witness (non-declaration `for…of` /
`for…in` heads) and stamped the tree at `1.0.0-alpha.17`; this is the evidence record for the release
candidate. Five fields:

| Field | Record |
| --- | --- |
| commit | `2ef7b0b75712ff398acfbf225c2bcbcb64c57069` |
| status | clean release-candidate tree; the dispatch is SHA-bound by `sha-guard` (`expected_sha=2ef7b0b75…`) and every job checks out `github.sha`; qualification writes only git-ignored tarballs/`.tmp` |
| command | `gh workflow run "AutoFlow CI" -f full_qualification=true -f expected_sha=2ef7b0b75…`; ABI step: `vp run --no-cache --fail-if-no-match --filter @openelement/tools-repo component-abi:consumer:check` running `node tests/fixtures/abi-package/run-consumer.ts --evidence .tmp/component-abi-evidence.json` |
| result | run conclusion success, **13/13 job instances success**; the ABI step executed in `packed-consumer-matrix (ubuntu-24.04)` and reported `C2/C3 summary: 17 PASS, 25/25 C3 rows PASS, 1 extra row(s) PASS, 0 UNRUN, 0 FAIL` |
| provenance | [AutoFlow CI run 46234995207](https://github.com/open-element/openelement/actions/runs/46234995207), ABI step in job [141258973383](https://github.com/open-element/openelement/actions/runs/46234995207/job/141258973383); validator/freeze-pin suites in the `test` job. The harness evidence file is git-ignored, so the job log is the durable record. |

This supersedes the integration-tip record above for the delivered release candidate. The C6 record
stays the historical gate-closing record; the contract (D-1…D-8) is unchanged by this round.

## Delivered surface (2026-11-29, PR #1832)

The decision and gate text above is the accepted build-time contract; this section is the exact
delivery split, so contract and delivery are not read as one. It restates the "deliberately not
landed" list above as an explicit three-way split.

- **Implemented.** The frozen build-time package-boundary contract stated above: the
  `componentManifest` schema types and `COMPONENT_MANIFEST_SCHEMA_VERSION`/`COMPONENT_ABI_VERSION`
  in `@openelement/protocol`, the compiler-side validator/artifact witness
  (`packages/compiler/src/internal/compiler/semantic-ir/generated-element/component-package.ts`)
  with its coded mismatch diagnostics and additive facade export, the router host error families
  and the duplicate-runtime guard, the `@acme/leaf-kit` fixture package with a fresh consumer app
  and the `run-consumer.ts` harness under `tests/fixtures/abi-package/` (25 C3 rows, including the
  four hardened-witness rows C3-18…C3-21 added after C6), the delivered witness hardening
  (validator suite 43 tests; the three refusal modes in D-7), the `component-abi:check` task
  (validator suite plus freeze pin) wired into `gate:release`, and the
  `component-abi:consumer:check` task mounted as the `Component ABI consumer proof (tarball
  harness)` step of the full-qualification `packed-consumer-matrix` job (Ubuntu leg). The evidence
  is the historical C6 record above plus the integration-tip full-qualification re-record
  ([run 46220262578](https://github.com/open-element/openelement/actions/runs/46220262578) at
  `c725c9b1a`, fixture-only and Chromium-only).
- **Accepted, not delivered.** Stock router auto-discovery of package components: a consumer
  supplies the component-module facts through its own host adapter (as the fixture app does), and
  only the duplicate-runtime guard is mounted in the production client build. (Update 2026-12-01: delivered by A18-04 I2 — the stock Router resolves, validates and answers the component-module facts itself — and the fixture app's hand-written adapter was retired to harness-only by I6; see [Delivered surface amendment (2026-12-01)](#delivered-surface-amendment-2026-12-01).) A supported in-tree
  package build/publish toolchain: staging is fixture-local
  (`tests/fixtures/abi-package/build-fixture.ts`), and a package build must copy the compiler's
  returned `entryName`/`classCandidates` verbatim. (Update 2026-12-01: the producer half is delivered — the supported programmatic producer entry `@openelement/compiler/package` (ADR-0187) replaced fixture-local staging in A18-04 I1; publication/registry remains not delivered.) A publication/version-compatibility policy: no
  registry, signing, provenance, npm-publish or package-semver policy is delivered — the delivered
  compatibility policy is the exact `schemaVersion`/`abiVersion`/`runtime.version` pin plus a
  repack per element release. Range/multi-generation support is likewise not delivered, and
  automatic multi-root class-candidate attribution is not promised.
- **Rejected or deferred.** The alternatives rejected above (a semver range first, a runtime ABI
  check in shipped bytes, styles/class facts in the entry, relying on the bundler's missing-export
  error, library-TSX recompilation or a runtime registry); a measured successor record may add an
  optional range later (D-6).

## Packed consumer consolidation (2026-12-11)

The CI ABI commands now use the same fresh tarball installation of the stock
Router fixture. `component-abi:consumer:check` requires Chromium on full CI
qualification and Windows, while `component-abi:stock-consumer:check` requires
all three browsers in the packed gate. The stock fixture covers real lifecycle
behavior, coded build refusal before publication, and compatible package
changes. Compiler validator tests still exercise the host capability's exact
artifact-witness diagnostics. The separate ABI matrix still installs matching
and mismatched historical and candidate package/runtime pairs. The evidence
records for the former hand-written host simulator below describe the
historical runs at their stated commits.

## Delivered surface amendment (2026-12-01)

This section amends the 2026-11-29 delivered-surface snapshot above without rewriting it: the A18-04
component-package productization lane (I1/I2/I3/I6) changed the split it recorded.

- **Delivered since that snapshot.** The supported programmatic producer entry
  `@openelement/compiler/package` (`buildComponentPackage`, ADR-0187) replaced fixture-local staging
  (I1). Stock-Router discovery and validation of precompiled component packages: the Router's own
  build/dev resolver resolves a bare specifier to the installed package, loads `componentManifest`
  through the one shared loader, validates it with the shared `validateComponentPackage` (schema / ABI
  / exact runtime pin, phase set, declared-entry artifact witness, row-to-artifact identity, style
  existence), and answers the compiler's existing `generatedComponentModule` capability — one
  implementation shared by build and dev, reachability-bounded so an installed-but-uncomposed package
  never fails a build, every failure the existing coded diagnostic with nothing emitted (I2; verified
  independently on a tarball-installed fresh app with no hand-written adapter and no workspace alias,
  while the fixture ABI harness stayed green at 25/25 C3 rows). The fixture app was rebuilt as a plain
  stock consumer app (`tests/fixtures/abi-package/app/`: a `vite.config.ts` mounting
  `openElement()`, a page route hosting the island, and the island composing the packaged component)
  and the hand-written host adapter left the consumer story (I6). The adapter survives ONLY as the
  independent harness's host-contract simulator
  (`tests/fixtures/abi-package/harness/host-contract.js`): it feeds the compiler's host capability by
  hand so the compiler/validator proof does not trust the Router. It is not a consumer requirement.
- **CSS asset delivery for packaged components (I3, 2026-12-01).** A consumed package component's
  `componentManifest`-declared sheets ride the SHIPPED style pipeline as if the consuming island's
  authored `openElement.styles` list had declared them (one carrier, one Vite-CSS-processed,
  content-addressed `.css` asset, no second emitter/hash/manifest): a LIGHT root gets the native
  `@scope (<island-tag>)` projection and exactly one document `<link>`; a CLIENT-ONLY SHADOW root gets
  the compiler-emitted module-graph import the shell adopts into the shadow root it creates; a
  SERVER-RENDERED composing shadow root has no compiler-proven DSD host producer, so the existing
  coded shadow-carrier refusal (`OE_ISLAND_STYLE_SHADOW_UNWIRED`) refuses instead of silently
  dropping the sheet. Declared sheets are resolved inside the installed package (real path), and a
  missing or escaping sheet fails closed with the existing `OE_PACKAGE_COMPONENT_STYLES_MISSING`
  family; an installed package nothing composes is still never read. Local (non-composing) island
  sheets and the declared class-candidate admission are unchanged. Evidence: stock-consumer harness
  rows `I3-*` (packed-tarball fresh app, no adapter/alias: asset + manifest record + exactly-one
  document link, client-only shadow adoption, local non-regression, coded refusals, dev resources)
  and Chromium styling before/after claim on the stock path; the independent harness stays at 25/25
  C3 rows.
- **Delivered after that lane (Update 2026-12-01, commit `d15fee6b3`).** Package `.d.ts` consumption in
  the stock path (I4: installed exports publish `types`, consumer `tsc` names the installed
  declarations, wrong props fail with TS2322 and a missing declaration with TS7016) and the
  three-browser stock-path end-to-end proof SSR → claim → update → dispose with independent
  instances, disconnect/reconnect and claim-failure rollback (I5: Chromium 147.0.7727.15 / Firefox
  148.0.2 / WebKit 26.4, 28/28 verifier rows; packaged sheet + composing-authored sheet applied
  before/after activation). Evidence: `r19-a18-04-i4-i5-f1.md`, `r19-verify-i45.md`. Publication/
  registry/signing/provenance, a package SemVer policy and range/multi-generation support remain not
  delivered.
- **Rejected or deferred.** Unchanged from the list above.

## Consequences

Positive: a compiled component package becomes consumable by a fresh app without library TSX or aliases; incompatibility is caught at build time with package/component, expected/actual and action diagnostics before any import row is emitted; the frozen surface is small enough to state in one page and to pin with one contract test; style/class data that cannot be recovered from shipped bytes gets one declared home instead of a second artifact reader; the PR2 lane does not change; duplicates and server spill continue to be caught by the existing guards rather than new machinery.

Negative and limits (Update 2026-12-01: the supported in-tree packaging half is now delivered — `@openelement/compiler/package`, ADR-0187; the staging wrapper is no longer the only path, while publication/registry and ranges remain not landed): an exact runtime pin makes every component package rebuild on every element release (the accepted cost of a verifiable first generation); a range is deferred, so ecosystem convenience is explicitly not promised; the claim cursor contract is the most delicate piece — C3-13 exercises claim-failure rollback and the C6 rows C3-16/C3-17 exercise claim-then-update on a claimed projection and disconnect/reconnect retention, so the claim contract is covered at the recorded fixture scope; metadata is a build-time declaration, so the consumer enforces declared-vs-installed consistency and an artifact witness, not provenance or signatures; automatic class-candidate scoping for components imported by roots of different kinds needs the attribution work ADR-0185 D-5 assigned to B4 and is not promised here; no supported in-tree packaging pipeline for recipe packages exists yet — staging is fixture-local (`tests/fixtures/abi-package/build-fixture.ts`) and a package build must copy the compiler's returned `entryName`/`classCandidates` verbatim, while a supported single-writer staging step remains future work; the interface snapshot gained additive symbols in protocol and the compiler facade and was regenerated with the repository writer in C2 (C5 `interface:snapshot` reports 6 packages matching).

## Alternatives rejected

- **Freeze a semver range first.** A range promises pairs no evidence exercises; ADR-0174 explicitly left ranges unselected. Rejected for v1; a measured successor can widen without re-reading old metadata.
- **Embed the ABI version in the emitted bytes and check at runtime.** Moves a build-time compatibility question into browser bytes and adds a runtime branch and error path for a condition that is decidable before bundling. Rejected.
- **Freeze the PR2 recipe entry byte-for-byte (wrapper names, source label, freeze literal).** Over-freezes implementation detail ADR-0185 D-7 reserved, and would turn harmless emitter refactors into ABI breaks. Rejected; only the consumer-facing surface is frozen.
- **Put styles/class facts in the entry (the ADR-0185 D-5 plan).** The shipped entry has neither and the facts are not recoverable from bytes; growing the entry changes the interop object for data a build consumes once. Rejected; metadata carries them.
- **Rely on the bundler's missing-export error for entry/phase mismatch.** Fails late, far from the authored import, and does not say expected/actual or which package/version is wrong. Rejected; artifact witness plus coded diagnostics.
- **Require library TSX recompilation or a runtime component registry to avoid versioning.** Reintroduces the recompilation mode ADR-0174 excludes and a runtime dispatch shape the model forbids. Rejected.

## What this record does not prove

- **The freeze is the build-time package-boundary contract, qualified by fixture evidence only.** The clean C6 record covers the C2 fixture, the C3 matrix, the C4 row and the three claim rows ruling #3 requires; the integration-tip record re-runs all of them at the delivered union tree. The claim-then-update and disconnect/reconnect rows drive the packaged entry's own `ssr`/`claim` phases directly (the harness supplies the compiled parent's call site as a claim-only recipe) and detach/re-insert the claimed DOM; they qualify that entry contract, not a stock-router consumer or the shell's disconnect/revive lifecycle.
- **No consumer qualification beyond the fixture (Update 2026-12-01: the stock-Router consumer path is now qualified by A18-04 I2/I3/I4/I5 on packed tarballs — the independent fixture harness remains one of two paths).** The C6 clean record and the integration-tip full-qualification record ([run 46220262578](https://github.com/open-element/openelement/actions/runs/46220262578) at `c725c9b1a…`) qualify one fixture package (`@acme/leaf-kit`), one fresh consumer app and one engine (Chromium 147.0.7727.15) — C6 at `64f9a859d…`, the delivered union tree at `c725c9b1a…`; no other consumer, package, bundler configuration or framework is exercised. The fixture app owns its host adapter: stock router auto-discovery of package components is not qualified and is not promised here. (Update 2026-12-01: the fixture app no longer owns a host adapter. A18-04 I2 delivered and independently verified the stock-Router consumer path at fixture scope, and I6 retired the adapter to the independent harness's host-contract input; the qualification boundary is otherwise unchanged — one fixture package, one fresh consumer app, build + dev render/update only on the stock path, no other consumer/package/bundler/framework, and I3/I4/I5 remain unproven.)
- **No registry, publication, signing, provenance or distribution mechanism**, and no package semver/dependency policy. The frozen contract is a build-time package-boundary contract, not an npm-publishing support statement.
- **No range semantics and no multi-generation support**: v1 accepts exactly one ABI generation and one exact runtime version; a package must be repacked per element release (the accepted cost of D-6).
- **No HMR/dev guarantee**, no child-edit invalidation (Update 2026-12-01: child-edit dev invalidation and the #1827 recovery path are delivered for the in-build recipe lane by A18-06 #1818), and no cross-engine matrix for the C2/C3 fixture path: only Chromium ran there; the A18-04 I5 stock-path lifecycle matrix did run on Chromium, Firefox and WebKit.
- **No component-internal compatibility**: markup, DOM structure, props semantics and reactivity remain governed by the TSX author contract and ADR-0183; style bytes and class-token values are explicitly not frozen (C3-14 compatible control).
- **No claim for the Alpha16 custom-element half of TSX-21, and no TSX-23/TSX-30 claim**: the C4 row exercises the cross-module component recipe / precompiled ABI half only.
- **No CE descriptor/package-island reopening**: descriptor rows and the generated-element ABI keep their own contract (ADR-0181).
- **No composition depth beyond one level**: every shape the PR2 lane refuses (conditions, lists, children projection, context, lifecycle, reusable JSX values, own resources, nested references) remains refused at the package boundary.
- **No build-identity or server/client skew claim**: that check stays separate.
- **No milestone, gate, release or performance claim.**

## The four questions (P7)

1. **Platform.** Static ESM imports resolved by the consumer build plus the platform's module cache; one shared element-runtime chunk per client build and custom-element registration only at the island root. No registry, no dynamic import, no serialized component handle, no new protocol.
2. **Compile-time cost.** The consumer pays one package-manifest read, an exact version comparison and one static AST witness per package module, cached for the build and negligible against compilation; the runtime pays exactly the same three generated calls the in-build lane already makes.
3. **SSR.** Unchanged: the package component's `ssr(props, host)` returns content bytes synchronously and the parent owns composition; per-render isolation and the no-reactive-graph, no-cross-request-state contract stay as recorded in ADR-0185 D-4.
4. **Prior art and deliberate difference.** Compiled-framework ecosystems ship compiled component packages (Marko, Svelte, Solid) and rely on ordinary package versioning plus bundler resolution; React ecosystem component registries resolve at runtime. This record keeps static resolution and adds a deliberately narrow, exact-versioned package metadata contract with a build-time artifact witness — a compatibility surface those precedents do not carry — while refusing the runtime registry shape they also avoid.

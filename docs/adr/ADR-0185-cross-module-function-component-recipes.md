# ADR-0185: Cross-module function-component recipes in the generated-element lane

- Status: **ACCEPTED** (2026-11-29; implementation landed in PR #1828 and verified there)
- Date: 2026-11-29
- Owner authorization: the repository owner directed the three-PR Alpha17 delivery on 2026-11-28; this record is the PR2 decision carrier (PR1 #1824, PR2 this record, PR3 the ABI qualification/freeze). Acceptance covers the in-build composition decision only: no release, ABI freeze, publication or milestone claim is created here (PR3 owns the freeze, ADR-0186).
- Amends: nothing.
- Number: 0185. ADR-0184 is owned by PR #1824 in the integration worktree (`.codex-alpha17/integration`); renumber only if that PR changes it.
- Related: [ADR-0173](./ADR-0173-component-execution-and-composition.md) (composition); [ADR-0174](./ADR-0174-generated-code-runtime-and-compatibility.md) (narrow generated-module ABI, deliberately not frozen); [ADR-0180](./ADR-0180-function-component-lifecycle-intrinsics.md), [ADR-0181](./ADR-0181-generated-element-ssr-and-retention.md), [ADR-0182](https://github.com/open-element/openelement/blob/2cce0ab1ba90ddffd52e115f68d7d443440bf103/docs/adr/ADR-0182-function-component-capability-api.md), [ADR-0183](./ADR-0183-one-reactive-contract.md); [TSX author contract](../architecture/tsx-author-candidate-contract.md) (TSX-09 `cross-module value (OPEN, Alpha17)`, TSX-21 scope boundary); [Compiler IR and ABI boundary](../architecture/compiler-ir-and-abi-boundary.md) §16 (`Cross-module recipe distribution — Alpha17`); [Product model](../architecture/product-model.md) (Alpha17 owns cross-module recipes).

## Context

**1. The contract already defers this capability to Alpha17.** The TSX author contract states it in one sentence: "Alpha16 does not require arbitrary cross-module function-component recipe composition; that ABI is deferred to Alpha17." The Compiler IR/ABI boundary lists "cross-module recipe distribution — Alpha17" as a deferred decision, and the product model gives Alpha17 "Full TSX productization, public composition APIs, cross-module recipes, precompiled consumers". This record changes the deferral's scope in one direction only: PR2 qualifies in-build component composition; the frozen ABI and the precompiled package consumer are PR3's delivered scope (ADR-0186), merged in the union tip.

**2. The current generated-element lane refuses the composed shape.** A compiled island whose source is `import { Child } from './Child.tsx'; export default function Parent(){ return <Child/>; }` fails at the authored tag with `OEIR_LEAF_UNKNOWN_COMPONENT` — "component '<Child>' is not declared in this module (external components are M06b2)" (`packages/compiler/src/internal/compiler/semantic-ir/generated-leaf/mount-emission.ts` `emitComponentRef`; the same refusal exists in `server-emission.ts` `emitSsrComponentRef`). The pinned negative row is `packages/compiler/__tests__/semantic-ir/generated-element.component-bindings.test.ts` ("cross-module component recipes"). The child module itself is not admitted either: the generated-element lane needs a host site fact (tag) a plain component module does not have, and if the child file is transformed at all it may be claimed by the server function-component lane, whose `__h`/`__t`/`__ssr` constructors are not a mount/claim recipe.

**3. The pieces this decision reuses already exist.** Module-local composition is landed: every component gets one module-level `<Name>__mount(scope, props, host)`, `<Name>__claim(scope, props, host, parent)` and `<Name>__ssr(props, host)` body, one `export function create<Name>Recipe(owner, host)`, per-read props getter records over the defining scope, and runtime-projection lineage (`packages/element/src/internal/compiled/runtime/recipe.ts`). Generated modules import primitives from the closed leaf-runtime subpath (`@openelement/element/internal/compiled/leaf-runtime`), and the client build already groups one shared element-runtime chunk by resolved package root (#1544, `packages/router/src/vite/internal/element-runtime-chunk.ts`). The compiler plugin already accepts host-supplied facts/capabilities of exactly the shape this decision needs (`generatedElementSite`, `resolveServerComponentModule` in `packages/compiler/src/internal/compiler/plugin.ts`), and `analyzeModuleSemantics` already reports exported function-component declarations (`isExportedServerComponentDeclaration` → `serverFunctionComponents`).

**4. The gap is a build-graph contract, not a DOM feature.** Parent and child are two emitted modules. Nothing today defines how one generated module names, imports, calls, retains and styles another generated module's component body while keeping one runtime instance, one ownership tree, one claim cursor and static fail-closed diagnostics. That interface is the subject of this record.

## Decision

**D-1. One identity: resolved module specifier + export name.** A cross-module target is identified by `RecipeIdentity = <stable module id>#<named export>`. The stable module id is the host's `stableModuleId` (project-relative POSIX id), never the authored specifier, a path suffix or a registry key; `stableModuleId` is already the islands pipeline's site-fact identity. Aliased imports resolve by exported name (`import { Child as Body }` → `#Child`). Two specifiers that resolve to one module are one identity and one child module instance per build graph (ESM module cache, not a runtime map). The emitted import keeps the AUTHORED specifier so relative form and relocatability survive; the resolved identity is the compiler's fact and dedupe key. `export default` is not admitted in this slice: the default slot is a module's role slot (island root / entry), a recipe module's components are named exports, and a default-imported JSX target fails closed with a diagnostic telling the author to export it by name.

**D-2. The compiler emits a static import of a child generated recipe module.** A module the host marks as a component-recipe module is compiled by a dedicated admission lane (`compileGeneratedRecipeModuleIfAdmitted`) that emits one frozen compiler-private entry per admitted named function-component export — the shipped shape is exactly `export const __oe_component_Child = Object.freeze({ mount, claim, ssr, source })` (`semantic-ir/generated-element/recipe-module.ts:450-458`), and the three phase members are unconditional: the lane fails closed unless the child generator emitted the mount/claim/SSR phase functions (`recipe-module.ts:433-448`). The `setup`, `classCandidates` and `styles` members are not emitted; the implemented/accepted/rejected split is recorded in **Delivered surface** below. The parent imports exactly the entries its JSX references (`import { __oe_component_Child as … } from "./Child.tsx";`) and calls the same three phase functions a module-local reference calls, except that the imported `claim` follows the explicit cursor contract in D-4 (module-level claim state is module-local and cannot be shared). The emitted bytes are static ESM: no dynamic `import()`, no `eval`, no runtime component registry, no serialized handle. The host supplies the admission fact and the parent-side resolver (mirroring `resolveServerComponentModule`); the compiler never guesses that a file is a recipe module. Admission roles are exclusive: a module admitted as an island (generated element) may not also be a recipe module, a recipe module is admitted before the server function lane, and a module claimed by both roles fails closed.

**D-3. One runtime, one module instance, one registration owner.** Parent and child generated modules import their primitives from the same closed `@openelement/element/internal/compiled/leaf-runtime` subpath, which resolves under one element package root; the existing #1544 grouping then gives one shared element-runtime chunk, and the B4 module-graph check extends that identity so a generated-module graph with zero or two resolved runtime copies fails closed with a coded build error instead of shipping two runtime instances. A recipe module never imports the generated-element shell and never calls `customElements.define`; exactly one module — the island root — owns the element class and its registration. The child body is emitted once per child module, so two parents importing it, or one parent referencing it twice, do not duplicate bytes or module state.

**D-4. Claim/SSR/mount ownership stays parent-owned, phase by phase.** *Mount*: the parent creates the child scope (`scope.child()`), calls the imported `mount(scope, props, host)`, registers the returned range cleanup and appends the nodes; the child registers everything it acquires on the scope it was handed; on throw the parent disposes that child scope and rethrows the original error (the M04 exception-safety mapping). *Claim*: module-local claims share one module-level cursor and activation queue, and that state cannot cross a module boundary. The imported `claim` therefore uses an explicit cursor contract: the parent passes its current DOM position (the node its own claim cursor is reading — not the enclosing `parent.firstChild`, which is only correct for a single first child), and the entry returns the adopted nodes plus the continuation position. The callee owns and drains its own module-local cursor and activation queue for that range; the parent continues from the returned continuation and never adopts the callee's cursor identity. A claim failure disposes with `dispose(false)`, keeps borrowed DOM and does not advance the parent's cursor, exactly as the module-local claim's rollback. *SSR*: the parent calls the imported `ssr(props)` synchronously and owns composition of the returned HTML string; the child emits content bytes only — no host tag, DSD template, stylesheet link or shell byte — and inherits the existing per-render, no-reactive-graph, no-cross-request-state contract. *Reusable JSX values*: `createRecipe` calls stay in the parent's defining scope and wrap the imported functions; the projection owner and lineage anchor remain the parent's.

**D-5. Retention and style facts are declared, not re-derived — accepted, not delivered as entry fields in this slice.** The target contract: a cross-module child reference is retention-eligible on the same terms as a module-local depth-1 reference: when the child generator emitted a setup factory, the recipe entry carries it and the parent's existing instance-ledger call retains/releases it by the same authored-span site key (B3 executes this; B2 emits the site key and the entry shape). A child shape that cannot expose a setup record is emitted non-retained and recorded as such, never silently retained. The entry also carries the child component's static class tokens and declared style specifiers as data; the importing ROOT's root kind decides the sheet scope (shadow root → component sheet, light root → document sheet), and the router registers the tokens once per `(root module, child identity, scope)` with identity dedupe. A recipe module no admitted root imports is not compiled, so an unimported child adds no bytes, no candidates and no graph edge. The shipped entry carries none of these fields; the delivered/not-delivered split and the current substitutes (no cross-module retention; static class tokens out of band at compile time only) are recorded in **Delivered surface** below.

**D-6. Fail closed, coded, at the authored location.** Each row produces a coded diagnostic at the parent's authored tag/import or the child's authored export and no emitted module; the lane never falls back to an inline copy, a runtime lookup, a missing export or a mount that renders nothing: (1) a specifier the host cannot resolve to a module compiled in this build; (2) an import form other than a static named binding (default, namespace, dynamic, or re-export provenance — the last until PR3, because identity must name the defining module); (3) an export the child module does not admit as a named function component (const, class, type, helper) — refused at the parent tag, not left to a bundler "missing export"; (4) a module admitted in two roles (recipe + island/generated element) or one the server lane already owns; (5) a cycle among generated modules (A → B → A), and a compiler-private export name that collides with an authored module export; (6) the shapes the module-local child slice already refuses keep refusing at the same authored span (no named props parameter, own `signal`/`computed` resources, a component reference inside a list-entry template); (7) a child component that requires a host binding the parent cannot supply, and a child that projects `props.children` (the children recipe's renderer channel across modules is PR3 ABI work); (8) a target outside this build's module graph (precompiled package, workspace package artifact, third-party module) — PR3 owns package-boundary composition.

**D-7. Boundary: internal mechanics unfrozen; the consumer-facing surface is PR3's freeze.** The emitted recipe entry's byte layout, wrapper names, module-local phase names, alias scheme, `source` format, refusal mechanics and host-option shapes are a compiler-private inter-module contract, not the public/narrow ABI of ADR-0174: no public export or subpath is added and no `COMPILED_MODULE_ABI_VERSION` is frozen for it. PR3 (C1–C6) freezes the precompiled cross-module ABI and may revise, rename or replace this internal entry behind its version metadata; at the union tip that freeze is ADR-0186's ABI v1 — the consumer-facing entry/phase surface and the package `componentManifest` metadata (with exact `schemaVersion`/`abiVersion`/`runtime.version` pins) are frozen, so changing that surface needs a new generation, not an additive field, while the internal mechanics above may still change within a generation. No independent consumer is qualified by this record. The one additive public-facade item (the recipe-module admission entry and its host-fact type, needed by host builds whose compiler binding is not the Vite plugin) is tracked in the interface snapshot and is not an ABI promise.

## The four questions (P7)

1. **Platform.** Static ESM imports plus the platform's module cache; custom elements appear only at the island root. No new registry, no new custom protocol, no dynamic dispatch.
2. **Compile-time cost.** Identity resolution, import emission, export-entry synthesis and the graph check are build work; runtime cost is one static import and the same three generated calls the module-local path makes.
3. **SSR.** Synchronous string composition; the child renders content only, the per-render no-graph contract is unchanged, and no rendered value or scope is shared across requests.
4. **Prior art and deliberate difference.** React/Vue/Solid imported components are resolved statically across files; this decision keeps that property. The deliberate difference is that each component body is compiled per module into explicit mount/claim/SSR functions with an ownership ledger and a `(resolved module, export)` identity, instead of a runtime component registry or an inlined expansion.

## Implementation record (2026-11-29, PR #1828)

The decision is implemented and verified in the same PR; this section records the evidence carrier
without repeating test output:

- **D-1/D-2** — the recipe lane (`semantic-ir/generated-element/recipe-module.ts`) compiles a
  host-marked module to a content-only leaf plus one frozen entry per admitted named export, and the
  parent emits one static import per resolved identity (`component-modules.ts`).
- **D-3** — the plugin passes the host facts (`generatedRecipeModule` / `generatedComponentModule`)
  and refuses a module marked in both roles; the Router derives the module set from each island's
  static import graph through the bundler resolver (`recipe-module-graph.ts`) and wires it into
  `build-client`, `build-ssg` and the dev transform.
- **D-4** — the claim crosses the module boundary through the explicit cursor handoff
  (`claim-emission.ts`), exercised in Chromium for claim-then-update, disconnect/reconnect,
  claim-failure rollback, two isolated parent instances and one shared child behind light and shadow
  parents.
- **D-6** — each fail-closed row has a coded diagnostic and a test: unresolved specifier, non-admitted
  export, non-static import form, two-role module, cross-module cycle
  (`OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_CYCLE`), unsupported child shape, children on a
  cross-module reference.
- Scope of the evidence: the browser matrix ran on Chromium, Firefox and WebKit; dedicated
  byte-identity pins cover non-composing modules. The limits listed under "What this record does not
  prove" remain in force.

## Delivery amendment (2026-12-01, A18-06 / #1818): children projection and depth-2

The PR2 delivery split above records `props.children` projection and nesting across modules as
D-6 refusals. A18-06 delivers both as extensions of THIS slice: no new executor, reactivity
engine, linker or partial compilation, and the component-facing ABI is unchanged.

- **`props.children` across the emitted import.** The child may project `{props.children}`; the
  parent's JSX children lower into the same caller-owned mount recipe the module-local path uses
  (a plain object in the ordinary `props.children` slot), the child's mount inserts it and its
  claim passes its live cursor object into the caller-owned claim-time recipe (the recipe body runs
  in the caller's module scope, so `claimRecipe` gained one optional `cursor` argument — the
  definition module seeds its own cursor with that object, advances it in place and restores it).
  SSR rides the same slot: the parent's generated children renderer is `props.children` in the
  child's props record and the child's exported `ssr` wrapper forwards it, so
  `ssr(props, host)` keeps its ABI v1 signature (ADR-0186 D-4) and the entry stays the frozen
  four-member `{ mount, claim, ssr, source }` object. Node identity, in-place claim adoption,
  projected-content updates and dispose are the shipped children-recipe semantics, now across the
  module boundary.
- **Depth-2 composition.** A recipe child resolves its own imported JSX tags through the SAME host
  `generatedComponentModule` resolver the island lane consumes; the graph scan's transitive
  closure already admitted grandchild modules, and the emitted child module carries one static
  import of the grandchild entry and the same parent-owned mount/claim/SSR calls. Cycles and
  island/recipe role conflicts keep their existing coded refusals.
- **Fail-closed rows.** A children-projecting child referenced with no JSX children fails closed at
  the authored tag (`OEIR_LEAF_MISSING_CHILDREN`), driven by a new host fact: the recipe-graph
  scan answers which admitted exports project children
  (`GeneratedComponentModuleFact.children` / `GeneratedRecipeModuleAdmission.children`), derived
  from the ONE compiler analysis. A same-module component reference inside a recipe child, a
  condition/list in a recipe child, a `children` prop value and the precompiled PACKAGE producer's
  children projection (package ABI v1 has no caller-owned children channel) all keep/emit coded
  refusals.
- **Still out of this slice.** Children projection inside a condition/list or reusable JSX value
  body, cross-module retention of a children-projecting child (the cross-module mount path stays
  non-retaining), and package/precompiled children composition. `props.children` remains a
  projection channel only: a value-position read is refused as before.

Evidence: `packages/compiler/__tests__/semantic-ir/generated-element.cross-module-children.test.ts`,
the A18-06 rows appended to `generated-element.cross-module-children.browser.test.ts` (real Chromium
SSR → claim → update → dispose for children and for the parent → child → grandchild chain),
`packages/router/__tests__/recipe-module-depth2.test.ts`, and the end-to-end plugin build row in
`generated-element.cross-module.plugin.test.ts`.

## Delivery amendment 2 (2026-12-01, A18-06 / #1818 increment B): child own state and dev child-edit invalidation

Increment B closes the two remaining #1818/BL-5/BL-6 rows without a new ABI generation. It extends
the SAME slice and emitters; no new executor, reactivity engine, linker or partial compilation is
introduced.

- **Own state (per projection).** A recipe child may declare `signal`/`computed`/`local`/`ref`
  resources and the client-only DOM write channels that make them observable (`event`, `ref`). The
  child has no shell instance and no caller supplies a bindings record, so each resource is created
  ONCE PER PROJECTION at the head of the child's own mount/claim body (the same evaluated-once
  position a setup local already has in a non-retained child) and once per render inside its SSR
  producer — the shipped ADR-0183 D-4 per-render rule the island root uses. Tracked slots subscribe
  through the shipped `bindSignalWrites` on the projection scope the parent created, so an update
  re-renders only the child's own slots and the parent's dispose releases the child's subscriptions
  with its own. The claim re-creates the state from the same initializer; an initializer the server
  cannot reproduce (`Math.random()`, `Date.now()`, a zero-argument `Date` construction) is refused
  with the new coded `OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_NONDETERMINISTIC`, so the rendered
  bytes and the claimed state always describe one value.
- **No entry/ABI change.** The frozen entry stays the four-member
  `Object.freeze({ mount, claim, ssr, source })` object and the parent side is unchanged (one static
  entry import, the shipped `{ bindings, propDeps }` child host record). D-5's retention half stays
  not-implemented: the per-projection shape needs no setup member, and the precompiled PACKAGE
  producer keeps its pre-slice refusal of own state (it does not pass the in-build admission option),
  so package ABI v1 bytes are untouched.
- **Parent-prop updates stay on the shipped channel.** A parent prop write still refreshes the
  child's prop-dependent slots through the per-read getter record and `host.propDeps`; the child's
  own state is independent of it (pinned in the browser suite).
- **Dev child-edit invalidation delivered.** A child-module edit re-derives the host recipe graph
  (A18-01's closure-based trigger); a fact-changing edit invalidates every consumer island and recipe
  module compiled from the old facts in BOTH dev environments and fails closed with the compiler's
  coded diagnostic until reverted, with no restart. A content edit re-compiles the child and takes
  the bounded full-reload path; the served SSR bytes and the client module graph agree (no claim
  mismatch). The generated-shape hot-update comparison now compiles the module with the SAME
  admission facts as the transform (`props.children`, the depth-2 resolver, own state) — the
  increment-A verifier's G1 — so an edit whose emitted text is unchanged keeps ordinary Vite HMR
  instead of forcing a reload. Real-`createServer` + Chromium regression evidence:
  `packages/router/__tests__/recipe-module-child-edit-dev.test.ts`; hook-level parity rows:
  `packages/router/__tests__/recipe-module-hot-update.test.ts`. The earlier "No HMR guarantee"
  limitation is thereby narrowed to what the tests do not cover (state preservation across a reload,
  module-replacement semantics, and node_modules dependency edits).

Evidence: `packages/compiler/__tests__/semantic-ir/generated-element.cross-module-own-state.test.ts`
and `…cross-module-own-state.browser.test.ts` (real Chromium SSR → claim → update → dispose rows and
two-instance isolation), the dev-server regression test above, and the `#1827` descriptor-rescan
recovery suite kept green.

## Delivered surface (2026-11-29, PR #1828)

The decision text above is the target contract; this section is the exact delivery split, so the
two are not read as one. It is the PR2-side companion of the PR3 record's delivery split (ADR-0186).

- **Implemented.** D-1 identity/dedupe; D-2 one static import and one frozen entry per admitted
  export, carrying exactly `{ mount, claim, ssr, source }` with all three phases unconditional
  (`packages/compiler/src/internal/compiler/semantic-ir/generated-element/recipe-module.ts:450-458`);
  D-3 one leaf-runtime and one module instance; D-4 parent-owned mount/claim/SSR with the explicit
  claim-cursor handoff; the D-6 coded refusals; the recipe import-graph walk, cycle refusal and
  per-importing-root-kind class-candidate registration; byte identity for non-composing modules.
- **Accepted, not implemented in this slice.** The D-5 retention half (a `setup` member on the
  entry plus parent instance-ledger retention) and the D-5 style half as entry data
  (`classCandidates`/`styles` members): the shipped entry has none of the three, the cross-module
  mount path is explicitly non-retaining (`mount-emission.ts:865-867`) while the retained
  instance-ledger path stays module-local (`:1188`), static class tokens exist only as the
  compiler return value consumed out of band (`recipe-module.ts:477`), and declared style
  specifiers are not delivered through recipe modules. D-2's earlier "present only when the child
  shape has them" wording is not observable either: the lane fails closed unless all three phase
  functions exist (`recipe-module.ts:433-448`).
- **Rejected or deferred.** Styles/class facts embedded in the entry are rejected in ADR-0186 D-5
  and its "Put styles/class facts in the entry" alternative; a consumer-visible `setup` phase is
  deferred as a new ABI generation (ADR-0186 D-4), not an additive field; package-boundary
  composition and the precompiled consumer are delivered by PR3 (ADR-0186), not by this record (D-6 row 8, D-7); HMR re-derivation of the
  recipe graph on child edits is deferred and recorded as the limitation below.

## Consequences

Positive: cross-file island composition works without a compatibility layer; the emitted graph stays static and tree-shakable (unused child modules drop out); one child body and one runtime serve every importer; no new runtime primitive is introduced; the module-local reference semantics (ownership, claim fidelity, SSR/claim parity, retention rules) are reused rather than re-implemented; and fail-closed diagnostics stay build-time and author-located.

Negative and limits: the build now depends on a host-supplied module fact and a graph walk (B4), so parent emission and child export synthesis are two handshake points that need a coded graph check rather than hope; admission carries a new precedence rule and refuses two-role modules; composing modules gain emitted import/call lines and their byte pins change (non-composing modules must be proven byte-identical); diagnostics now name two files and must carry both; the style-attribution rule makes class candidates a function of the importing root, not of the child module; dev/HMR child-edit invalidation is not proven by this record; and the slice keeps the D-6 refusals (default export, children projection, own reactive resources, depth-2 retention, package targets). Governance when the status changes to ACCEPTED: `docs/adr/README.md` gains the 0185 row (no annotation; a plain ACCEPTED record needs none), and `adr-index:check` / `docs-index:check` stay green.

Test matrix (each row its own evidence; PR2 lane B5 runs the browser matrix on the repository's three-engine policy):

| Layer | Row |
| --- | --- |
| Compiler unit | identity/dedupe; static import + export entry; fail-closed D-6 rows; byte identity for non-composing modules; no shell import / no `customElements.define` in a recipe module |
| Compiler browser | SSR → claim → mount; update; disconnect/reconnect retention; two instances isolated; two parents → one child module instance; failure rollback |
| Router/build | dev and prod graphs include the child module; one element-runtime chunk; missing-entry coded failure; class-candidate attribution |
| Typecheck | emitted parent + child modules type-check through the plugin's `typeCheckEmitted` path |
| Absence/negative | no new public subpath; no second element-package copy; no dynamic import; child module removed from the graph when unimported |

## Alternatives rejected

- **Inline expansion** (copy the child body into the parent module at every reference). Duplicates the body per reference site, destroys one-body-per-component and the `(module, export)` identity, inflates bytes and makes SSR/claim byte parity ambiguous. Rejected.
- **Runtime dynamic lookup** (registry or serialized component handle, resolved at mount time). Moves identity, failure and version questions to runtime, defeats static tree-shaking and build-time fail-closed, and adds a second dispatch shape. Rejected; the import is static.
- **Source-level re-export resolution** (follow barrel re-exports to the defining module at compile time). Identity becomes ambiguous across packages and needs a resolver the ABI freeze will own; refused in PR2 by D-6 row 2 and left as a PR3 candidate.
- **Require the precompiled/frozen ABI now.** Would block PR2 on PR3's evidence gate and conflate in-build composition with package distribution. Rejected; PR3 owns it.

## What this record does not prove

- **No ABI freeze by this record.** This record leaves the recipe entry's internal mechanics unfrozen and declares no metadata/version contract for it. ADR-0186 (PR3, C6/ACCEPTED) freezes the consumer-facing interop surface as ABI v1 — the exported `const`/`Object.freeze` four-member entry, the three phase signatures, the content-only invariant, the one-static-import form and the package `componentManifest` metadata with exact `schemaVersion`/`abiVersion`/`runtime.version` pins — and the union tip's full qualification ([run 46220262578](https://github.com/open-element/openelement/actions/runs/46220262578) at `c725c9b1a`) re-runs one fixture tarball consumer (Chromium 147.0.7727.15); this record's own evidence still qualifies none of that.
- **No precompiled consumer from this record (TSX-21).** This record composes only modules the same build compiles. PR3's ADR-0186 delivers and qualifies one fixture-scope precompiled consumer at the union tip (a real tarball installed into a fresh app with no library TSX and no workspace alias, Chromium only); that delivery is not this record's evidence.
- **No HMR guarantee.** Dev transforms must stay structurally consistent, but child-edit invalidation, state preservation and module-replacement semantics are not promised here. Recorded limitation (2026-11-29; verified against the dev watcher wiring and by re-running a dev-server probe): the recipe-module graph is re-derived only by an islands-directory watcher event or at build start, so editing a component module outside the islands directory keeps the previous graph facts (a stale child entry import in the parent transform) until an islands-dir change or a dev-server restart.
- **No arbitrary cross-module JSX value support.** TSX-09's `cross-module value` row is not closed; this record covers component references only.
- **No public API or package metadata from this record.** This record adds no export subpath, descriptor row, protocol type or runtime error code to a public contract; only one host-facing admission entry rides the compiler facade with its snapshot delta. PR3's ADR-0186 adds the package-side public surface — the `componentManifest` schema types and `COMPONENT_MANIFEST_SCHEMA_VERSION`/`COMPONENT_ABI_VERSION` in the existing `@openelement/protocol/manifest` subpath, an additive compiler facade export, and the `COMPONENT_ABI_DIAGNOSTIC`/`PackageComponentErrorCode`/duplicate-runtime code families — as additive symbols in existing subpaths, not a new export subpath.
- **No milestone, gate, release or performance claim.** Evidence is PR2's own test matrix and byte measurements, not a milestone exit.

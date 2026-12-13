# ADR-0185: Cross-module function-component recipes in the generated-element lane

- Status: **ACCEPTED**
- Date: 2026-11-29
- Authority: Owner direction on 2026-11-28, implemented in PR #1828. A18-06 (#1818) extended composition on 2026-12-01.

## Decision

**D-1. Resolve once.** Identifying a child by the authored import would split aliases and conflate identical relative paths from different parents. The host resolves the import and uses `<stableModuleId>#<named export>` with a project-relative POSIX module ID. The build graph supplies `generatedRecipeModule` and `generatedComponentModule` facts.

**D-2. Compile each body in its own module.** `compileGeneratedRecipeModuleIfAdmitted` emits a frozen entry per admitted named component. Parents statically import each referenced identity once. Aliases and repeated projections share the module, while each projection owns its state.

**D-3. Share one runtime.** Generated modules use `@openelement/element/internal/compiled/leaf-runtime` under one Element package root. The client graph enforces shared runtime grouping (#1544). Only the island shell registers a custom element.

**D-4. The parent owns composition.**

- On mount, the parent creates a child scope, passes it to the child, registers range cleanup and appends the nodes. A throw disposes the child scope and propagates the original error.
- On claim, the parent passes its current DOM position. The callee seeds and restores its own cursor and activation queue, drains the range and returns adopted nodes and a continuation. The caller advances only on success. Failure uses `dispose(false)` to preserve borrowed DOM.
- On SSR, the child returns synchronous content HTML. The parent owns the shell, declarative shadow DOM and styles. Each render has isolated state with no persistent reactive graph.
- Reusable JSX values retain the defining scope and lineage of the caller.

**D-5. Keep style facts separate.** Class candidates propagate to each consuming root. The entry contains exactly `mount`, `claim`, `ssr` and a diagnostic `source`. It provides no setup factory or cross-module retention guarantee.

**D-6. Reject unsupported imports at build time.** Unresolved modules, missing or inadmissible exports and invalid compositions produce coded diagnostics at the authored import, tag or export. Cycles report `OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_CYCLE`. A failed compilation emits no module.

**D-7. Scope the guarantee.** Generated names, source formatting, host options and wrapper layout remain private within a build. [ADR-0186](./ADR-0186-component-abi-metadata-and-version-range.md) defines the separately compiled package boundary.

## Composition amendment (2026-12-01)

The compiler supports parent → child → grandchild composition. For a direct `props.children` projection, the caller supplies the JSX recipe in the ordinary children slot. Claim temporarily transfers the live position to the caller and returns the continuation to the callee. Mount and SSR use the same slot. A missing required projection reports `OEIR_LEAF_MISSING_CHILDREN`. This decision covers direct projection within a build and excludes arbitrary value reads, conditional projection and precompiled package projection.

Child signals, computed values, locals, refs and event handlers belong to each projection. Local writes use `bindSignalWrites`, while parent dependencies flow through `host.propDeps`. Non-deterministic initializers such as `Math.random()` and `Date.now()` risk divergent SSR and claim and report `OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_NONDETERMINISTIC`.

Development edits recompute recipe facts and invalidate previous and current consumers across environment graphs, including client and SSR. Changes requiring regeneration trigger reload. Ordinary HMR handles unchanged output shape where safe. State persistence across reload is outside the contract.

## Rationale and verification (P7)

Static ESM composition follows the imported-component model familiar from React, Vue and Solid. Resolution and graph checks run during compilation. The module cache shares code without a runtime registry or duplicating bodies at call sites. Explicit phase calls keep SSR synchronous and make claim rollback local to the range.

The Router suites for [recipe builds](../../packages/router/__tests__/recipe-module-build.test.ts), [nested composition](../../packages/router/__tests__/recipe-module-depth2.test.ts), [graph invalidation](../../packages/router/__tests__/recipe-module-invalidation.test.ts) and [development edits](../../packages/router/__tests__/recipe-module-child-edit-dev.test.ts) exercise these boundaries.

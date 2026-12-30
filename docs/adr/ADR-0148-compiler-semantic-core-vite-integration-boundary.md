# ADR-0148: Compiler semantic core and Vite integration boundary

- Status: ACCEPTED; AMENDED 2026-10-31
- Amends: the earlier compiled-element model (now [ADR-0173](./ADR-0173-component-execution-and-composition.md) and [ADR-0174](./ADR-0174-generated-code-runtime-and-compatibility.md))

## Decision

The private compiler has two one-way layers:

```text
Vite hooks, graph, HMR, chunks, manifests
                    |
                    v
       Vite integration shell
                    |
                    v
 bundler-neutral compiler semantic core
                    |
                    v
 Part Program, diagnostics, source mappings
```

The semantic core owns OpenElement class/decorator/TSX meaning, deterministic Part and Region
identity, lowering, diagnostics, and source-span data. Its inputs are explicit. It must not import
Vite/Rollup types, HMR/dev-server state, routing, SSG, Hono, deployment code, ambient time, network,
or mutable global build state.

The Vite shell owns scheduling, module identity, resolution, caches, HMR, virtual modules, chunking,
manifest aggregation, source-map composition, and presentation of diagnostics. It may optimize when
the semantic core runs but may not redefine language or Part Program semantics.

Compiler and Element runtime meet only through a deterministic, serializable, versioned artifact.
Generated browser/runtime/declaration graphs contain no compiler implementation or Vite plugin.
The core remains private; another bundler or a public compiler package requires a separate decision.

## Verification

- Direct semantic-core fixtures run without Vite.
- A forbidden-import check enforces the dependency direction.
- Canonical inputs produce byte-stable programs, metadata, diagnostic codes, and locations.
- Vite integration tests cover transforms, source maps, HMR, splitting, and manifests.
- Cross-package fixtures pass server serialization, browser creation, and DOM claim.

## Addendum (2026-10-11): public compiler package now exists

The "requires a separate decision" branch for a public compiler package has
been taken: the semantic core ships inside the public `@openelement/compiler`
package (`packages/compiler`). The boundary itself is unchanged — compiler and
Element runtime still meet only through the deterministic, serializable,
versioned artifact, and generated graphs still contain no compiler
implementation or Vite plugin.

## Amendment (2026-10-31): accepted next architecture, implementation pending

[ADR-0174](./ADR-0174-generated-code-runtime-and-compatibility.md) replaces the
absolute single-serializable-artifact constraint for the accepted next backend
with separate compile-time IR, generated-module ABI and HTML/data wire contracts.
Keep the bundler-neutral semantic core, one-way integration boundary, forbidden
imports, deterministic diagnostics/maps and public compiler addendum. Current
Part Program implementation remains until qualified replacement; new backend
implementation is NOT RUN and no ABI/wire format is frozen here.

# Architecture

OpenElement has two public products: Element and Router. The remaining packages
adapt, scaffold, build, and distribute those products.

This file is the current view of the architecture documents. The authority is
each document's own front matter (`status:` / `topic:` / `summary:`); the block
below is maintained by hand from those documents and mirrors their active set.

<!-- gen:begin docs-architecture-index -->

## In force

Every active document in this directory and the governing entry point outside it. The
authority is each document's `status:` / `topic:` / `summary:` front matter; this table is
maintained by hand from those front matter records.

| Topic | Document | Summary |
| --- | --- | --- |
| Alpha20 scope and Beta entry | [Alpha20 — native delivery, simpler tooling and the last Alpha](./alpha20-plan.md) | Scoped registries, native TSX, Hono v5 and Oros built on Doc Kit Core with package-local agent manuals and official site adoption. |
| Author contract | [TSX author contract](./tsx-author-candidate-contract.md) | TSX authoring rules, compiler admission boundaries and runtime verification. |
| Author contract — TSX case catalogue | [TSX author case catalogue](./tsx-author-candidate-contract-cases.md) | Author-facing behavior and failure cases for TSX compilation, rendering and claim. |
| Beta1 scope and acceptance | [Beta1 implementation and acceptance](./beta1-plan.md) | HTML-first progressive enhancement for Beta1: scope, decisions, verification evidence and remaining acceptance. |
| Beta2 scope and acceptance | [Beta2 scope and acceptance](./beta2-plan.md) | Beta2 stabilization plan: leaner Router installs, reactive-snapshot diagnostics, stricter checks, and 1.0 contract freeze preparation. |
| Canonical compiler-native architecture | [Compiler-native architecture](./compiler-native-architecture.md) | The product architecture, shared semantics, generated browser execution, independent server rendering and platform boundaries. |
| Compiler expression lowering and source maps | [Compiler expression lowering and source maps](./m03-expression-identity.md) | Expression identity, type erasure, evaluation order and authored source locations through generated output. |
| Compiler IR and ABI boundary | [Compiler IR and ABI boundary (M01)](./compiler-ir-and-abi-boundary.md) | The M01 six-layer contract, IR, server/client backends, narrow ABI, build metadata and wire; ABI freeze belongs to Alpha17. |
| Compiler lexical binding model | [Compiler lexical binding model](./m03-scope-resolution.md) | Binding identity, JavaScript scope and snapshot semantics, and the host's import classification contract. |
| Design principles (P1–P8) | [Design principles](./design-principles.md) ([设计原则](./design-principles.zh.md)) | The design constitution; every change is reviewed against it and amending it requires an ADR. |
| Development and gate contract | [Shared development contract](../agent-contract.md) | Canonical commands, generated surfaces, gate semantics and the diagnostics consumption contract. |
| JSX values and repeatable children | [JSX values and repeatable children](./jsx-value-and-children-model.md) | The compiler's mount-recipe model, per-read props semantics, projection ownership and evidence. |
| JSX values and repeatable children — execution detail | [JSX values and repeatable children — execution detail](./jsx-value-and-children-model-execution.md) | Recipe lineage, lifetime cleanup, per-read evaluation, retained connections and observable server/browser parity. |
| M07-5 protocol record | [M07-5 protocol record](./m07-5-protocol-record.md) | Private generated-leaf rules for marker emission, attribute seeds, mismatch identity and HTML namespace checks. |
| M07b static sibling ranges | [M07b static sibling ranges](./m07b-static-sibling-ranges.md) | Parent-scoped sibling ranges, paired markers, static activation and rollback of partially committed claims. |
| M08 list wire protocol | [M08 list wire protocol](./m08-list-wire.md) | The private generated-leaf list wire, canonical primitive keys, occurrence matching, read-only claim verification and permitted seed state. |
| M08 text boundary protocol | [M08 text boundary protocol](./m08-text-boundary.md) | Generated dynamic-text and condition markers, verification before activation, parser restrictions and claim failure behavior. |
| M14 full-await definition | [M14 full await](./m14-full-await-definition.md) | The two admitted await positions in async server components and the located OEC9032 diagnostics. |
| Product scope and accepted direction | [Product model](./product-model.md) | The two public products (Element and Router) and the accepted 2026-11-03 direction. |
| Production browser entry applicability | [Production browser entry applicability](./p1-applicability-record.md) | What counts as a production browser entry, how the emitted graph is observed, and where coverage requires an explicit candidate receipt. |
| Router and server runtime | [Router and server runtime](./router-and-server-runtime.md) | HTML-first application layer, HTTP and Hono layering, the Vite adapter, the Nitro output path and the server contract boundary. |
| Runtime architecture | [Compiler and element runtime](./compiler-and-element-runtime.md) | How the compiler, generated custom elements, server renderer and Router share component and DOM ownership. |
| Security and release engineering | [Security and release engineering](./security-and-release-engineering.md) | Delegated generic checks, the OpenElement-specific test layers and the release evidence rules. |
| Security baseline matrix | [Security baseline matrix](./security-baseline-matrix.md) | The OWASP-class control index: which controls the framework owns at a seam it fails closed on, which belong to the application or deployment layer, and which channel each reaches. An index with recorded gaps, never a compliance claim. |
| Shim inventory | [平台适配与临时实现（P5）](./shim-inventory.md) | Active platform adapters and temporary shims with their owners, source locations, removal conditions and dispositions. |

## Governing entry points outside this directory

- [Active decision records](../adr/README.md)
- [Release state](../release/release-state.json)

## Beta 3 locked specification

- [Beta 3 locked specification (Single Source of Truth)](./beta3-spec.md) — D1-D8 govern the spec drafts, migration table and ADR-0205; implementation checkpoints and release authorization remain separate.
- [Beta 3 capability migration and single ownership](./beta3-capability-migration.md)

## Frozen / superseded

- [Seams registry](./seams.md) — frozen ownership registry, still the gated guard index read by `tools/repo/check-seams.ts`; new ownership decisions live in the capability migration table.
- [Beta 3 architecture proposal](./beta3-step-by-step-plan.md) — superseded by the locked specification.
- [Packages and distribution](./packages-and-distribution.md) — Beta 2 six-package baseline, superseded by ADR-0205; historical context only.

A second active statement of the same topic is a defect. A change that alters which document is
active updates the document front matter and this file in the same commit.

<!-- gen:end docs-architecture-index -->

## Rules

1. Exactly one active document per topic. A second active statement of the same
   topic is a defect, not a second opinion; keep this file in sync by hand.
2. Use Git history to inspect retired process evidence.
3. A change that alters which document is active updates the document front
   matter and this file in the same commit.
4. Current decisions live in the [ADR index](../adr/README.md).
5. Prototypes never count as completion; green CI never counts as browser
   qualification; no prototype creates a version, tag, publication or release
   claim.

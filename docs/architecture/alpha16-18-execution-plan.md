---
status: active
topic: Compiler and release qualification
summary: Acceptance evidence for compiler, runtime, browser and packed consumers on the release candidate.
---

# Compiler and release qualification

The [compiler-native architecture](./compiler-native-architecture.md) defines the
implementation boundaries. The [semantic verification guide](./alpha16-18-semantic-test-matrix.md)
lists the observations to collect for affected behavior.
[ADR-0173](../adr/ADR-0173-component-execution-and-composition.md) and
[ADR-0174](../adr/ADR-0174-generated-code-runtime-and-compatibility.md) govern the
execution model and the release gate.

## Compiler and runtime evidence

| Gate | Required evidence |
| --- | --- |
| G1 | Generated code mounts, updates and disposes in a browser. Compiler refusals retain diagnostics and authored locations. |
| G2 | A running leaf and a stateful hostless list preserve region and owner isolation. Run the same list through SSR, claim, update and disposal with identity, cleanup and mismatch assertions. |
| G3 | Ordinary authoring and the supported packed consumers verify public types, import resolution and runtime ownership across package boundaries. Apply this gate before freezing an author API or recommending a starter default. |

## Release qualification

Qualify the fixed candidate revision on supported build and runtime paths,
including Chromium, Firefox and WebKit. Use the
[release workflow](../../.github/workflows/autoflow-release.yml) and
[evidence provenance rules](./evidence-baseline.md) to bind results to the
candidate. Include the independent tarball install with no workspace aliases
and the real production browser graphs from all applicable builds.
[Production graph applicability](./p1-applicability-record.md)

| Surface | Release evidence |
| --- | --- |
| Browser and server | Real generated component behavior, server-owned serialization, DSD, property seeds, request-time rendering and claim. Browser graphs keep Hono out of reachable entries and islands. |
| Build and SSG | Router uses consistent identities, routes and generated style facts. Cross-system artifact owners and consumer tests live in the [seam registry](./seams.md). |
| Generated ABI and public API | Reject build skew and unsupported artifacts. Compare public exports with the tracked snapshot and verify types and metadata from the tarball. [IR and ABI boundary](./compiler-ir-and-abi-boundary.md) |

### Output safety and budgets

Verify the [private-artifact boundary](../adr/ADR-0171-private-artifact-static-boundary.md)
and publication allowlist on their real hosts. Apply the
[packed starter budget](../agent-contract.md#packed-starter-javascript-budget)
to the shared runtime, reference island and home closures. Budget changes
require measurements and owner approval.

### Retained platform concerns

- Compare the packed Custom Elements Manifest, declarations and published
  `customElements` metadata at the candidate revision.
- Preserve property-only arrays and objects, admitted JSON seeds, and the
  in-process trusted HTML capability. Check form association, reset, restore,
  required validity and custom states through the platform.
- Exercise connection lifetime, foreign tags and server rendering in actual
  [web component consumers](../integrations/web-components-interop.md).

### P5 evidence

Record the active capability, its owner, observable behavior, remaining
limitations and test outcome at the reviewed revision. A change affecting a
supported capability needs a tracked disposition and owner approval. Start
with the [capability inventory](./alpha16-capability-inventory.md) and
[runtime contract](./compiler-and-element-runtime.md).

## Server rendering and future scope

Verify full await in a text child and a nested server-component prop, including
the located refusals and server-only graph isolation. Browser setup stays
synchronous. The [await definition](./m14-full-await-definition.md) also records
ownership, cancellation and security requirements for bounded defer.
[Current Router contract](./router-and-server-runtime.md)

## Decision provenance

[Original Alpha16–18 plan](https://github.com/open-element/openelement/blob/e655a0bab6f1396f4ed1a10208794e51e592b0ce/docs/architecture/alpha16-18-execution-plan.md)
· [Verified Alpha16 matrix](https://github.com/open-element/openelement/pull/1814#issuecomment-7161223186)
· [Owner sign-off](https://github.com/open-element/openelement/pull/1814#issuecomment-7161266060)

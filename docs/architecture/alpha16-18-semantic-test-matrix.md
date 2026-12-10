---
status: active
topic: Semantic verification
summary: Test obligations for compiler and runtime changes, with the original Alpha16–18 case matrix and signed results in Git history.
---

# Semantic verification

Use the [compiler and release qualification contract](./alpha16-18-execution-plan.md)
and the [current compiler and runtime contract](./compiler-and-element-runtime.md)
to select observations for the change. Record the commit, scenario, assertion,
verdict and command or artifact for each observation. The
[evidence rules](./evidence-baseline.md) explain which results qualify a candidate.

| Surface | Evidence to collect when affected |
| --- | --- |
| Authored types and compiler admission | Accepted syntax and types, rejected input, a stable diagnostic code and the authored location. |
| Browser lifecycle | Real generated code mounts, updates and disposes. Repeated insertion creates distinct owners and cleanup releases resources. Verify generated custom-element platform behavior through the relevant published capability. |
| SSR and claim | Parse server output and verify that claim reuses DOM nodes and retains input value, focus and selection. Verify keyed identity, current event-handler values, balanced subscriptions and bounded mismatch recovery. |
| Claim failures | Verification writes nothing before activation. An activation failure releases claimed resources. An earlier dynamic write may remain. [List wire and permitted seed states](./m08-list-wire.md#41-permitted-seed-state-the-single-m08-definition) |
| Async server components | Exercise both admitted await positions and the located refusals. Check the client build graph for server-only code. [Await definition](./m14-full-await-definition.md) |
| Browser compatibility | Run applicable browser-facing release scenarios in Chromium, Firefox and WebKit. |
| Distribution | Install the candidate tarballs in a fresh project. Verify ordinary consumer imports, declarations and generated runtime behavior across the package boundary. |
| Output cost | Attribute generated code and shared helpers across the reachable entry closure. |

The executable source, release and packed gates are defined in
[gate descriptors](../../tools/repo/gate-descriptors.ts). The full-await
[typecheck](../../packages/compiler/__tests__/server-component-full-await.typecheck.test.ts)
and [execution tests](../../packages/compiler/__tests__/server-component-full-await.test.ts)
cover authored inputs and emitted output. The
[packed ABI consumer](../../tests/fixtures/abi-package/README.md) exercises the
independent install.

## Alpha16–18 evidence

The original [30-case matrix](https://github.com/open-element/openelement/blob/f79f6aee973cc16dde06cde51c1978f262477259/docs/architecture/alpha16-18-semantic-test-matrix.md)
and its annexes preserve the per-case applicability, evidence grades and signed
revisions for that work. [M03–M07](https://github.com/open-element/openelement/blob/f79f6aee973cc16dde06cde51c1978f262477259/docs/architecture/alpha16-18-matrix-m03-m07-annexes.md)
covers frontend parity and leaf mount and claim.
[M08](https://github.com/open-element/openelement/blob/f79f6aee973cc16dde06cde51c1978f262477259/docs/architecture/alpha16-18-matrix-m08-annexes.md)
covers the stateful SSR and claim chain.
[TSX](https://github.com/open-element/openelement/blob/f79f6aee973cc16dde06cde51c1978f262477259/docs/architecture/alpha16-18-matrix-tsx-annexes.md)
covers generated custom elements and full await.

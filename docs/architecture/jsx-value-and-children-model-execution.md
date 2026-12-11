---
status: active
topic: JSX values and repeatable children — execution detail
summary: Recipe lineage, lifetime cleanup, per-read evaluation, retained connections and observable server/browser parity.
---

# JSX values and repeatable children — execution detail

[The recipe model](./jsx-value-and-children-model.md) defines the author-visible
result. The internal runtime implements ownership, allocation and cleanup for
each admitted projection.

## 4.1 Projection ownership and disposal

### 4.1a Disposal versus detachment

`LifetimeScope.dispose()` aborts the signal, disposes live children in
insertion order, then runs registered resource cleanups in reverse order.
`dispose(true)` also runs range cleanups in reverse order. Its detach flag
cascades through live child scopes. Disposal is idempotent. A child already
disposed without detachment keeps its DOM, and a second call cannot upgrade
the earlier disposal. Ordinary disconnect keeps owned DOM for reconnect.
Branch replacement and keyed deletion dispose the removed projection and
detach its range. All registered cleanups are attempted and the first error
surfaces. [Lifetime scope](../../packages/element/src/internal/compiled/lifetime-scope.ts)

### 4.1b Exception-safe setup and insertion

The projection owner exists before props initialization and construction.
Acquired listeners and subscriptions register cleanup as they become live.
Mount rollback removes partial inserted ranges and releases resources. Check
failures before node creation, after partial construction, after subscription
or listener registration, during insertion and during nested setup. The
original construction error propagates even if cleanup also throws.

Claim rollback releases resources and preserves borrowed nodes. Verification
failures write nothing before activation. If activation starts and then throws,
earlier activation writes may remain. [Projection insertion](../../packages/element/__tests__/compiled-runtime/recipe-insertion.test.ts) ·
[Projection claim](../../packages/element/__tests__/compiled-runtime/recipe-claim.test.ts)

### 4.1c Owner lineage and cross-owner projection

Lexical dependencies belong to the definition owner. The projection owns its
resources and DOM. The runtime checks that both sides are live and that the
inserting scope is permitted by the definition scope's lineage before allocating
a projection. A stale definition or foreign lineage produces a coded failure
with the recipe's source label. The owner representation and insertion API are
internal. [Runtime recipe code](../../packages/element/src/internal/compiled/runtime/recipe.ts)

### 4.1d Reconnect and resource revival

Generated custom-element setup and its retained local state belong to the
logical instance. Each connection replays its connection hooks, re-arms live
bindings over retained DOM and owns its own cleanup. Disconnect releases
connection resources, while explicit teardown releases the retained instance.
Retained hostless children follow the owning host and their own retention
policy. Count the resource graph expected for the fixture, with each live
registration established once. Scope object identity is an implementation
detail. Platform detach and reinsert can affect focus even when framework
claim preserves every node. [Lifecycle intrinsics](../adr/ADR-0180-function-component-lifecycle-intrinsics.md) ·
[Lifecycle browser cases](../../packages/compiler/__tests__/semantic-ir/generated-element.lifecycle.browser.test.ts) ·
[Retained instance browser cases](../../packages/compiler/__tests__/semantic-ir/generated-element.root-instance.browser.test.ts)

## 4.2 Observable evaluation

| Situation | Evaluations |
| --- | --- |
| Recipe creation | Zero authored props reads and zero setup runs. |
| Insertion and tracked updates | A prop evaluates on each dependent getter read, including repeated reads in a single evaluation. |
| Keyed prop replacement | Replacement changes the backing value. The getter evaluates on subsequent reads. |
| Setup destructuring | One read per destructured property. A later getter change leaves the snapshot intact. |
| Event dispatch | The handler runs at dispatch and evaluates props on each read it performs. |
| SSR | Setup and local expressions needed by the producer evaluate in authored order. Serialization reads each prop as needed. Setup reachable solely from intrinsic event or ref channels is pruned. |
| Fresh mount or claim | Setup runs once per logical client instance. Each expected logical subscription is established once. |

The owner decision of 2026-11-05 fixes per-read semantics. Three reads in one
update execute the getter three times. Any memoization that changes counts,
values or side-effect order changes the contract. Compare fresh mount and claim
for the same client phase, and record server-only and client-only evaluations
separately. [Getter and SSR composition tests](../../packages/compiler/__tests__/semantic-ir/generated-leaf.composition-ssr.test.ts) ·
[Event and ref seam](./seams.md)

## 4.3 Props, children and keys

A getter closes over its defining scope. The generated prop dependency
channel selects which bindings refresh. Top-level setup aliases and
destructuring follow the authored JavaScript evaluation site. Component props
and the callback read during dispatch can therefore see a replacement item
while retained private state stays with the keyed instance.

A JSX children projection receives a caller-owned recipe. Each use creates its
own projection, with a live cursor passed across an admitted in-build import
when claiming. An ordinary function passed as a prop retains ordinary call
semantics. Duplicate keys fail closed, and a positional list uses the
corresponding index. [Cross-module children browser cases](../../packages/compiler/__tests__/semantic-ir/generated-element.cross-module-children.browser.test.ts) ·
[List claim and keyed identity](./m08-list-wire.md)

## 4.7 SSR, mount and claim

SSR emits the ordered regions that corresponding client insertions adopt. The
browser's claim checks structure and applicable seed states before activating
bindings. Verification compares phase-labelled counts, DOM and attributes,
input and selection, marker/key order, bounded failure and authored error
identity. The server emits HTML from the same semantic model through its own
backend. [Compiler and runtime contract](./compiler-and-element-runtime.md) ·
[Semantic verification](./alpha16-18-semantic-test-matrix.md)

The [original §4 design and execution notes](https://github.com/open-element/openelement/blob/f79f6aee973cc16dde06cde51c1978f262477259/docs/architecture/jsx-value-and-children-model-execution.md)
preserve the early sketches, milestone obligations and decisions that preceded
the current implementation.

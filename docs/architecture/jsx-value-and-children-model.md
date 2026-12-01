---
status: active
topic: JSX values and repeatable children
summary: Mount recipes, evaluation timing, the owner/region model and the disposal contract.
---

# JSX values and repeatable children: execution model

Date: 2026-11-03. Status: **DESIGN — the mount-recipe model is implemented** by the
runtime insertion primitive in `packages/element/src/internal/compiled/runtime/recipe.ts`,
which follows §4 and chose the sealed-object shape left open by §8 item 1; the §4.1d
reconnect and §4.7 dual-backend obligations stay OPEN. Baseline:
`4f1f2001b24909086f7e7efe9e5016d48d615c91`.

Revised 2026-11-05: props-getter evaluation is **decided per-read** as owner
semantics (§4.2a); that is a policy decision, not implementation or verification.
The async/defer scope item in §8 is corrected; reconnect resource revival (§4.1d)
and dual-backend observable parity (§4.7) are recorded as OPEN obligations with
named owning milestones.

This note answers one question the Alpha16–18 contract cannot proceed without:
what a JSX expression produces at runtime, and how one such value can be
inserted more than once without becoming a shared DOM region.

It is an architecture decision, not an ABI. Helper names, module layout and
type spellings below are illustrative and **not frozen**. §1–§3 record the
2026-11-03 tree that motivated the design; §4 is the implemented model.

## 1. What exists today

JSX has no runtime representation. `packages/element/src/jsx-runtime.ts` exists
only so TSX typechecks, declares `JSX.Element` as an uninhabited nominal type
(`jsx-runtime.ts:44-53`), and every factory throws `JSX_OUTSIDE_COMPILER`
(`jsx-runtime.ts:20-42`). The compiler lowers JSX into Part Program tree nodes
and never emits a JSX value (`compile.ts:109-186`).

Composition is therefore limited in two concrete ways:

- A compiled class component's `render()` must be a single return of one
  intrinsic element (`compile.ts:141-152`); fragments at the root are rejected
  (`lower-program.ts:450-465`, `lower-program.ts:818-820`).
- Nested function composition exists only in the server lane, where an
  uppercase tag lowers to a direct call of the imported binding that returns an
  HTML string (`server-component.ts:1-33`, `:186-215`). That is eager
  string composition, not an instance model.

The elements that a repeatable-value model must build on already exist:

| Primitive | Where | What it provides |
| --- | --- | --- |
| Owner tree | `lifetime-scope.ts:4-26` | parent/child scopes, attach refuses a disposed parent |
| Idempotent disposal | `lifetime-scope.ts:83-109` | child-then-own ordering, one failing cleanup does not stop the rest, first error rethrown |
| Range cleanup | `lifetime-scope.ts:63-69` | removing the nodes one region owns |
| Keyed entries | `runtime/blocks.ts:119-152` | `EachEntry { key, scope, nodes, item, itemBox }` plus `byKey` |
| Live item for keyed reuse | `runtime/blocks.ts:175-190`, `:204-224` | `itemBox` read at dispatch time so a reused entry keeps current data and current event handlers |
| Region builder/updater | `runtime/blocks.ts:246`, `:356`, `:599` | `buildWhen/updateWhen`, `buildEach/updateEach` |

`itemBox` matters for this design: the repository already accepts that a keyed
reuse must keep the DOM and the instance while changing the data a handler
reads. Props replacement (TSX-04) is the same problem one level up.

## 2. Requirements

From the owner-approved direction:

1. `const c = <Counter />` then `{c}{c}` creates **two** instances: two owners,
   two signal sets, two DOM regions, two cleanups.
2. Repeated children projection creates independent subtrees.
3. No public VNode ABI, no generic browser interpreter, no `cloneNode` of a
   mounted DOM region.
4. Lexical dependencies stay those of the **definition site**; cleanup
   ownership belongs to the **projection site**.
5. Ordinary JavaScript in a function is a snapshot; explicit `computed` is
   reactive; a computation written directly inside a JSX dynamic expression is
   tracked by the compiler.
6. The same model must serve SSR, fresh mount, claim, update and dispose.

## 3. Rejected models

**Public VNode / element descriptor.** A tagged data object (`type`, `props`,
`children`) resolved at runtime is a small VDOM. Rejected: it reintroduces
runtime type dispatch and a generic reconciliation entry point, and it makes
the compiler's static knowledge optional rather than authoritative.

**Eager creation at value evaluation.** If `<Counter />` immediately allocated
an owner and DOM, the value would be a mounted region; inserting it twice means
either sharing one region (rejected) or moving it (state loss, platform
callbacks). It also allocates for values that are never inserted.

**`cloneNode` duplication.** Copies DOM without instances, signals or
subscriptions; the two copies would diverge on the first update. Rejected.

**A second renderer keyed by strings.** Reintroduces tag-name dispatch and a
parallel execution path that is not compiled per site.

**Closure-backed template + clone (Solid-style) as the *semantic* model.** A
`<template>` clone per instance is a legitimate *implementation detail* for an
intrinsic subtree, but it cannot express component children, server execution,
or props replacement. It is not the contract.

## 4. Recommended model: compiler-emitted mount recipes

A JSX expression that appears in **value position** (bound to a local, passed
as an argument, returned from an ordinary function, stored in an array) is
lowered to a **mount recipe**: a compiler-generated closure.

```text
recipe(owner, parent, before) -> Node[]      // illustrative signature
```

It is opaque, non-serializable, has no type tag, and is not part of the public
API surface. It is created without touching the DOM and without reading any
signal.

Author view:

```tsx
function App() {
  const counter = <Counter step={step.value} />;
  return <>{counter}{counter}</>;
}
```

Emitted shape (conceptual; helper names unfrozen):

```js
import { insert, component } from '<internal generated runtime>';

function App(__owner) {
  // Creation: allocates one closure. No DOM, no instance, no signal read.
  const counter = (__o, __parent, __before) =>
    component(__o, __parent, __before, Counter__mount, () => ({
      get step() { return step.value; },
    }));

  // Two insertion sites: each creates its own owner and its own instance.
  return [
    /* slot 0 */ (__o, __p, __b) => insert(__o, counter, __p, __b),
    /* slot 1 */ (__o, __p, __b) => insert(__o, counter, __p, __b),
  ];
}
```

An earlier draft claimed `insert` was the **only** new runtime primitive. That
claim is withdrawn: it was made before the disposal and ownership questions below
were worked through.

What the model actually needs, and what already exists:

```js
// Prototype form — ILLUSTRATIVE, and deliberately incomplete.
function insert(owner, recipe, parent, before) {
  const scope = owner.child();          // projection-site owner (exists)
  const nodes = recipe(scope, parent, before);
  scope.addRangeCleanup(() => removeNodes(nodes));
  return nodes;
}
```

| Requirement | Status | Evidence |
| --- | --- | --- |
| child owner | exists | `LifetimeScope.child()` (`lifetime-scope.ts:28-30`) |
| deferred range removal | exists | `addRangeCleanup` (`lifetime-scope.ts:63-69`) |
| removal actually triggered | **must be decided by the caller** | see §4.1a — a range cleanup only runs under `dispose(true)` |
| definition-owner liveness check | **new internal check required** | `LifetimeScope` exposes `disposed`/`active` (`:32-38`) but no identity or provenance |
| projection-owner ancestry check | **open** — needs an internal token or query | parent link is private (`#parent`, `:5`) |
| exception-safe partial rollback | **new code required** in generated mount | §4.1b |

So the honest statement is: **`insert` is a compiler-emitted call site, not a
proven single primitive.** Whether it is one function, a small internal object, or
generated inline code is OPEN and is decided by the test obligations in §9, not by
this document.

**Execution detail.** §4.1–§4.7 — the mount-recipe mechanics, disposal and
detachment, evaluation timing, props getters, children recipes, keys and the
SSR/mount/claim path — are specified on the
[execution detail page](./jsx-value-and-children-model-execution.md). Section
numbers (§4.x) are stable across the two pages; the decision, its requirements
and the rejected alternatives stay here.

## 5. Model comparison

| Model | Public VNode | Runtime dispatch | Independent instances | Lexical capture | SSR | Cost |
| --- | --- | --- | --- | --- | --- | --- |
| **Mount recipe closure (recommended)** | no | no | yes | native closures | host parameterized | one closure per value site; one owner per insertion |
| Lazy descriptor object | effectively yes | yes (tag switch) | yes | must encode refs | needs serialization rules | object + dispatch |
| Eager instance at creation | no | no | no (one region) | n/a | awkward | allocates unused values |
| `cloneNode` duplication | no | no | no (no signals) | n/a | impossible | cheapest, semantically wrong |
| Closure template + clone (Solid-style) | no | no | yes for intrinsics | yes | needs separate string path | one template per instance |

The template-clone row is not rejected as an optimization: an intrinsic-only
subtree may be cloned from a `<template>` (never from mounted DOM) once
profiling justifies it. It cannot be the contract, because it cannot express
components, children, or props replacement.

## 6. Generated-code sketch for the stateful list

Illustrative only; the point is that instance boundaries are explicit.

```js
// authored: <li key={item.id}>{item.name}<input value={draft.value}/></li>
function Row__mount(scope, props) {
  const draft = signal(props.get('item').name);   // private state, once
  const li = document.createElement('li');
  scope.addRangeCleanup(() => li.remove());
  bindText(scope, li, () => props.get('item').name);
  const input = document.createElement('input');
  bindProperty(scope, input, 'value', () => draft.value);
  listen(scope, input, 'input', (e) => { draft.value = e.currentTarget.value; });
  li.append(input);
  return [li];
}
```

On keyed reuse the list block replaces what `props.get('item')` returns; the
`li` node, the `draft` signal, the input's current value and the listener are
all preserved, and the text binding re-runs. That is TSX-04's contract
expressed as code, and it is why the DOM identity assertions matter more than
text assertions.

## 7. Costs and risks

| Cost | Expected magnitude | Measurement obligation |
| --- | --- | --- |
| One closure per value-position JSX site | small, per evaluation | generated-bytes attribution (ADR-0174) |
| One `LifetimeScope` per instance and per insertion site | one object each | instance-count test on the stateful list |
| Props getter record per instance | one object per instance | compare coarse vs per-property |
| Claim marker protocol extension | bytes on the wire | wire-size gate before Alpha17 |

Risks:

- **Recipe identity is invisible.** Two insertions are indistinguishable in
  source; only the runtime distinguishes them. Tests must assert two distinct
  `LifetimeScope`s, not just two DOM nodes.
- **Deferred insertion after disposal.** A recipe captured and used after its
  defining owner disposed must fail closed with a coded diagnostic; captured
  signals would otherwise write to dead scopes.
- **Side effects in props expressions move.** Evaluation is per read, and
  therefore per insertion; this is a behaviour authors will hit. It must be
  documented and tested, not patched with a cache (§4.2a).
- **Claim order.** Repeated insertion means claim must reproduce a sequence, not
  a set; the marker protocol must encode order.
- **Cross-module recipes** (`import { Row } from 'lib'` then `<Row/>` in another
  package) require the precompiled ABI and remain OPEN for Alpha17.

## 8. What this document does not decide

OPEN, and must be resolved by evidence rather than by preference:

1. Final helper names, module path, and whether recipes are functions or a
   sealed internal object with a single call method.
2. Props tracking granularity (instance version vs per-property signal). This is
   an invalidation-channel choice only; getter evaluation is decided as per-read
   (§4.2a), so no variant may cache values.
3. Whether intrinsic-only subtrees use template cloning as an optimization.
4. The claim marker protocol for ordered repeated insertion.
5. Cross-module recipe distribution format.
6. Dynamic component types (`const C = cond ? A : B; <C />`) — rejected for
   Alpha16, needs an explicit `Dynamic` primitive with its own ownership rules.
7. Server-side recipe execution host for **bounded deferred regions** only
   (Alpha18). Ordinary async server components, including full-await output, are
   **M14 / Alpha16b** and are specified in
   [server rendering](./compiler-native-architecture.md#server-rendering);
   they are not an Alpha18 host question. **SUPERSEDED HISTORY:** an earlier
   revision of this list said "for async (Alpha18)", conflating the two
   capabilities.
8. HMR state preservation when a recipe's defining module is replaced.

## 9. Test obligations before this model may be called implemented

Additional obligations introduced by §4.1a–§4.2a and §4.1d, beyond the ten
listed further below:

11. **Detach vs dispose**: ordinary `dispose()` leaves owned DOM in place;
    `dispose(true)` removes it. A test asserts both, because the difference is
    what makes reconnect work.
12. **Setup failure rollback** for each row of the §4.1b matrix: assert no
    surviving nodes, no surviving listeners, no surviving subscriptions, the
    original error surfaced, and every cleanup attempted.
13. **Owner lineage**: projection from a live descendant succeeds; projection
    from a non-descendant fails closed; insertion after the definition owner is
    disposed fails closed. Assert the failure is coded and source-located.
14. **Evaluation counts** (TSX-28): number of times a props expression runs for
    creation, insertion, update, keyed replacement, and claim. Under the per-read
    decision, three bindings reading one getter in one update produce three
    evaluations, not one cached value.
15. **Claim parity of counts, phase-labelled**: record the SSR, fresh-mount and
    claim counts separately. SSR-only reads are listed and excluded from the
    mount comparison; claim matches fresh mount for the same post-claim phase —
    the three phases are not forced to one equal number.
16. **Reconnect revival** (§4.1d): setup count stays 1; the fixture's expected
    logical subscription graph is reproduced with no duplicates and no loss
    (dynamic branches may hold zero or several, so "1" is not a universal count);
    private state survives; retained DOM/input is not additionally destroyed;
    platform focus differences are recorded, not asserted. Physical scope
    identity is not an acceptance criterion — revive creates a fresh
    `LifetimeScope` today, and resource-scope identity is OPEN.
17. **Dual-backend parity** (§4.7): for the same authored input, compare
    phase-labelled observable results across SSR, fresh mount and claim — counts,
    DOM and attributes, seed versus post-claim state, claim marker/key/order,
    bounded recovery, and error propagation. M06 and M08 own the compared
    results, M07 is the leaf-claim prerequisite, and M13 owns browser/server
    qualification. Sharing the IR is not evidence.

Minimum, on the stateful list slice (Slice 2), each asserting instance counts
and owner identity — not only rendered text:

1. Same recipe inserted twice: two owners, two private signals, two cleanups.
2. Two instances share one external signal: one write updates both, and
   disposing one leaves the other subscribed.
3. Repeated children projection: two independent subtrees; deleting one
   projection leaves the other live.
4. Deferred insertion: create, wait, insert — insertion still works and uses
   current prop values.
5. Recipe used after its defining owner disposed: coded failure, no DOM write.
6. Keyed reuse: DOM identity, input value, focus, selection, handler sees the
   new item, `draft` preserved.
7. Key change: new instance, no state carry-over; duplicate key: coded failure.
8. Projection across owner subtrees: coded rejection.
9. SSR/mount/claim behavioural parity for the same list, including repeated
   insertions; counts are compared per phase, with SSR-only reads recorded
   separately rather than forced equal to client counts.
10. Dispose with a throwing cleanup: remaining cleanups still run, first error
    surfaces once.

Each item lists the phase matrix in
[the semantic test matrix](./alpha16-18-semantic-test-matrix.md). A pass at
compile time, or a generated-source snapshot match, does not satisfy any of
them.

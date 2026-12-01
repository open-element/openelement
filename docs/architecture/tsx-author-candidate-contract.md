---
status: active
topic: Author contract
summary: 30 review cases with the approved TSX semantics; candidate APIs are unreleased and are not implementation evidence.
---

# TSX author candidate contract

Date: 2026-11-03. Status: **CANDIDATE / NOT IMPLEMENTED OR VERIFIED**.
Baseline: `4f1f2001b24909086f7e7efe9e5016d48d615c91`.

Revised 2026-11-05: props getters are **decided per-read** (TSX-28), which is
also a correction to TSX-03 and TSX-09; reconnect resource persistence (TSX-14)
and dual-backend parity (TSX-18) are recorded as OPEN obligations with named
milestones.

This contract is the author-facing half of
[ADR-0173](../adr/ADR-0173-component-execution-and-composition.md) and
[ADR-0174](../adr/ADR-0174-generated-code-runtime-and-compatibility.md). Its
execution model — including reusable JSX values and repeatable children
projection — is specified in
[JSX values and repeatable children](./jsx-value-and-children-model.md). It is
not an alpha.15 tutorial, not a runnable suite, and not a frozen public API.

## Reading the samples

Every snippet is candidate TSX that cannot be imported today. Names such as
`component`, `signal`, `computed`, `Children`, `onConnect`, `onDispose`, `ref`,
`context`, `provide`, `useContext`, `nativeElement` and `ErrorBoundary` are
review notation with **unreleased, unselected signatures**. Standard JSX syntax
is the input target; React semantics are not. `Item`, `loadItems` and similar
names stand for application inputs.

Rules that hold for every case in the case catalogue:

1. Setup runs once per logical instance per environment. SSR and client
   initialize separately; the server runs no connection callback.
2. Ordinary locals, destructuring and ordinary function calls keep JavaScript
   semantics. Only explicit `computed` and computations written directly in a
   JSX dynamic expression are reactive.
3. A JSX expression in value position is a **mount recipe** — a lazy insertion
   description. Creating it allocates no DOM and no instance; each insertion
   creates its own owner, instance and DOM region.
4. Cleanup belongs to the projection site; lexical dependencies belong to the
   definition site.
5. `props` is a read-only record whose property reads are tracked and evaluated
   on **every read** (no per-tick cache); `children` is a recipe, not a DOM
   fragment.
6. A value not statically known is checked by a runtime guard carrying a source
   location. The guard is not a renderer fallback.

Phase vocabulary: **SSR**, **Mount** (fresh client DOM), **Claim** (existing SSR
DOM), **Update**, **Dispose**. An `n/a` in the matrix is valid only with a stated
reason. Record setup/cleanup counts, source locations and resource counts with
test probes, not a new public debugging API. Generated-source snapshots alone are
insufficient. All implementation tests in this document are **NOT RUN**.

## 1. Approved revisions

These five cases carry the owner-approved semantics from 2026-11-03 and are the
first thing to re-review; the remaining cases must not contradict them.

### TSX-03 — props reads versus destructuring

```tsx
const Label = component((props: { readonly value: number }) => {
  const { value: snapshot } = props;
  return <p>{props.value}/{snapshot}</p>;
});
```

Parent moves `value` 1 → 2: `props.value` renders `2`, `snapshot` stays `1`,
setup does not re-run, the instance is preserved.

Required mechanics: props are read-only input; a property read performed inside
a tracked context is tracked; destructuring reads once during setup and is
therefore a snapshot; nested objects are not deep-proxied; ordinary locals are
never silently converted into signals; the author never wires a subscription by
hand.

OPEN: whether the props record is one versioned source or per-property signals
(model note §4.3). Both satisfy the author-visible contract **only while every
read re-evaluates the getter** — evaluation is per-read (model note §4.2a,
APPROVED). The choice is an invalidation-channel and cost decision; a variant
that returns a cached value per version changes observable counts and is not an
equivalent option.

### TSX-04 — keyed identity with props replacement

```tsx
const Row = component((props: { readonly item: Item; readonly save: (i: Item) => void }) => {
  const draft = signal(props.item.name);
  return (
    <>
      <span>{props.item.name}</span>
      <input value={draft.value}
        onInput={e => { draft.value = e.currentTarget.value; }} />
      <button onClick={() => props.save(props.item)}>Save</button>
    </>
  );
});
```

Accept: **preserve identity, update props.** Same key and same component type ⇒
instance kept, `draft` kept, props updated, rendering updated, handler reads the
new item, DOM identity preserved as far as the platform allows. No setup
re-execution, no signal re-initialization, no stale capture. Deleting the row
disposes it fully; key or type change creates a new instance; reorder must not
lose state.

Implementation requirement that is easy to skip: the value behind `props.item`
must be replaceable **while existing effects and handlers keep reading the
current one** — the invariant the runtime already enforces for list entries
through `itemBox`
(`packages/element/src/internal/compiled/runtime/blocks.ts:204-224`).

### TSX-05 — ordinary computation, computed, inline JSX expression

```tsx
const snapshot = props.items.filter(i => i.name.includes(query.value));   // once, at setup
const live = computed(() => props.items.filter(i => i.name.includes(query.value)));
```

```tsx
return <p>{props.items.filter(i => i.name.includes(query.value)).length}</p>;  // tracked
```

| Position | Semantics |
| --- | --- |
| ordinary setup local | snapshot, evaluated once |
| explicit `computed` | reactive derivation |
| JSX dynamic expression | compiler-established fine-grained tracking |
| ordinary event handler | ordinary JavaScript at dispatch time |

The inline form decides whether the model feels natural, so it is not optional:
the compiler must wrap that expression — and only that expression — in a tracked
evaluation that updates the single dependent DOM location. Wrapping the whole
component body in one effect is prohibited.

### TSX-09 — reusable JSX values

```tsx
const counter = <Counter />;
return <>{counter}{counter}</>;
```

Accepted: a JSX value in value position is a **lazy, reusable insertion
description**. Two insertions produce two instances with independent owners,
private signals, DOM regions and cleanups. The value may also be stored, returned
from an ordinary function, placed in an array, or inserted later.

Not accepted: sharing one mounted region; moving one instance to two positions to
simulate duplication; `cloneNode` of mounted DOM; a public VNode type; a runtime
type table that resolves a component from a value.

The execution model, generated-code shape, evaluation timing and failure modes
are in [the model note](./jsx-value-and-children-model.md). The author-visible
consequence that must be tested rather than discovered: props expressions are
evaluated **per read**, not once when the value is created — so an insertion
sees current values, and two insertions can observe different ones.

### TSX-10 — repeatable children projection

```tsx
function Frame(props: { children: Children }) {
  return <><section>{props.children}</section><aside>{props.children}</aside></>;
}
```

Accepted: **children may be projected more than once; each projection is an
independent owner and region.** Deleting one projection leaves the other live.
Two boundary rules:

- Lexical dependencies come from the definition site; cleanup ownership comes
  from the projection site.
- Projection must stay inside the defining owner's subtree in Alpha16. A
  cross-owner projection (teleport/portal) is a coded rejection, not a silent
  orphan.

Ordinary functions remain ordinary: `props.render('A')` runs only where the
author calls it, and its result is inserted at that site. Passing a function as a
prop never converts it into a recipe.

**Case catalogue.** The 30 case definitions (§2) are specified on the
[case catalogue page](./tsx-author-candidate-contract-cases.md); the section
numbers (§1–§6) are stable across the two pages.

## 3. Applicability matrix

| Case | SSR | Mount | Claim | Update | Dispose | Note when n/a |
| --- | --- | --- | --- | --- | --- | --- |
| TSX-01 | ✔ | ✔ | ✔ | n/a | ✔ | static content has nothing to update |
| TSX-02 | ✔ | ✔ | ✔ | ✔ | ✔ | computed caching OPEN |
| TSX-03 | ✔ | ✔ | ✔ | ✔ | n/a | dispose covered by TSX-27 |
| TSX-04 | n/a | ✔ | ✔ | ✔ | ✔ | identity is a client property |
| TSX-05 | ✔ | ✔ | ✔ | ✔ | n/a | evaluation-count test |
| TSX-06 | ✔ | ✔ | ✔ | ✔ | ✔ | |
| TSX-07 | n/a | ✔ | ✔ | ✔ | ✔ | movement is client-side |
| TSX-08 | ✔ | ✔ | ✔ | ✔ | ✔ | positional rule |
| TSX-09 | ✔ | ✔ | ✔ | ✔ | ✔ | see model note |
| TSX-10 | ✔ | ✔ | ✔ | ✔ | ✔ | see model note |
| TSX-11 | ✔ | ✔ | ✔ | ✔ | n/a | |
| TSX-12 | n/a | ✔ | ✔ | ✔ | ✔ | refs are client-only |
| TSX-13 | ✔ | ✔ | ✔ | ✔ | ✔ | provider lifetime OPEN |
| TSX-14 | n/a | ✔ | ✔ | ✔ | ✔ | no SSR connection |
| TSX-15 | ✔ | ✔ | ✔ | ✔ | n/a | guard has a location |
| TSX-16 | ✔ | ✔ | ✔ | ✔ | n/a | arrays only |
| TSX-17 | ✔ | n/a | n/a | n/a | n/a | server-only component |
| TSX-18 | ✔ | n/a | ✔ | ✔ | ✔ | |
| TSX-19 | ✔ | ✔ | ✔ | ✔ | ✔ | reset policy OPEN |
| TSX-20 | n/a | ✔ | ✔ | ✔ | ✔ | foreign internals not claimed |
| TSX-21 | ✔ | ✔ | ✔ | ✔ | ✔ | in the consumer project |
| TSX-22 | ✔ | ✔ | n/a | ✔ | n/a | dev-only replacement |
| TSX-23 | ✔ | ✔ | ✔ | ✔ | ✔ | |
| TSX-24 | ✔ | ✔ | ✔ | ✔ | ✔ | |
| TSX-25 | n/a | ✔ | n/a | ✔ | ✔ | deferred insertion is client-side |
| TSX-26 | n/a | ✔ | n/a | ✔ | ✔ | |
| TSX-27 | n/a | ✔ | ✔ | n/a | ✔ | |
| TSX-28 | ✔ | ✔ | ✔ | ✔ | n/a | counts are the assertion |
| TSX-29 | n/a | n/a | n/a | n/a | n/a | rejected with a diagnostic |
| TSX-30 | ✔ | n/a | ✔ | n/a | ✔ | ordered insertion |

An `n/a` without the stated reason is a contract defect.

## 4. Cross-cutting negatives

These must fail closed with a source location in every phase where they apply:

1. JSX executed outside the compiler pipeline (the existing `jsx-runtime.ts`
   guard).
2. A component whose program is missing.
3. A JSX value used as a DOM node, string or property without insertion.
4. A recipe inserted into a disposed owner, or projected across owner subtrees.
5. Duplicate keys, and key/type replacement that would reuse state.
6. Non-renderable runtime values (the TSX-15 list).
7. Unbounded iterables and unbounded defer.
8. Server-only modules reachable from a client graph.
9. A dynamic component type (TSX-29).
10. Mixed build identity between server output and the client bundle.

## 5. OPEN items

Each needs a measurement or an evidenced decision, not more prose:

1. Props tracking granularity (version signal vs per-property) — the
   invalidation channel only; getter evaluation is per-read (TSX-28), so no
   variant may cache values.
2. Recorded count for an inline expression that reads one getter several times
   in a single evaluation — per-read semantics is decided; only the recording
   form is open.
3. Claim marker protocol for ordered repeated insertion.
4. Cross-module recipe distribution (Alpha17) and whether a recipe may cross a
   package boundary before the ABI exists.
5. Intrinsic-subtree template cloning as an optimization.
6. Context default representation and reactivity.
7. `onConnect` / `onDispose` final names and signatures — names only; reconnect
   resource persistence is not deferred with them (model note §4.1d).
8. HMR state preservation.
9. Iterable admission beyond arrays.
10. Whether an explicit insertion escape hatch is public at all.

## 6. Review and implementation sequence

1. Owner reads TSX-03/04/05/09/10 and states the expected behaviour per sample.
2. Disagreements change this contract, not the documentation of the
   implementation.
3. Alpha16 implements Slice 1 → Slice 2 → Slice 3 in order; each slice fills its
   matrix rows with real browser evidence.
4. Public API names are frozen only after G3 (author and consumer evidence).
5. No case may be marked implemented, typechecked, browser-qualified or released
   by the existence of this document.

See also: [the execution plan](./alpha16-18-execution-plan.md),
[the semantic test matrix](./alpha16-18-semantic-test-matrix.md),
the audit (retired into Git history on 2026-11-10).

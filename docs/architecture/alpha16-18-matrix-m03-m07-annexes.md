---
status: active
topic: Semantic evidence grid — M03–M07 annexes
summary: Recorded M03 frontend-parity and M06/M07 mount, claim and leaf evidence for the Alpha16–18 semantic test matrix; an annex of the active evidence grid.
---

# Alpha16–18 semantic test matrix — M03–M07 annexes

Annex of [the Alpha16–18 semantic test matrix](./alpha16-18-semantic-test-matrix.md): the legend, grid and evidence rules live on the matrix page; this page records the M03–M07 results.

## M03-scope recorded results — frontend parity evidence

Evidence head: `5cfd2fc80` (LOCAL run; PR #1734, squash SHA pinned by the next
slice). Scope: the admitted function-component grammar only. **T+** = the
fixture type-checks (TypeScript is the authority — the frontend is not a
checker), **T−** = a type error is reported for the stated misuse, **C+** = the
production function frontend compiles it cleanly, **C−** = a source-located OEC
diagnostic is produced. Artifacts:
`packages/compiler/__tests__/semantic-ir/m03-frontend-matrix.test.ts`
(T/C rows), `m03-sourcemap-parity.test.ts` (expression-level Source Map parity
for TSX-22), `m03-security-parity.test.ts` (per-position security negatives),
and the A4a `function-frontend.test.ts` Alpha15 diagnostics-parity harness.

| Case | T+ | T− | C+ | C− | Evidence artifact |
| --- | --- | --- | --- | --- | --- |
| TSX-01 roots/fragments/empty | pass | pass | pass | pass | `m03-frontend-matrix.test.ts` — TSX-01 row (fragment multi-root; non-JSX return `OEC9040`) |
| TSX-02 signal/computed | pass | pass | pass | pass | TSX-02 row (`signal`/`computed` A1-classified resources; unresolved computed body `OEC9043`) |
| TSX-03 props/destructuring | pass | pass | pass | pass | TSX-03 row (destructured props snapshot; array-pattern props parameter `OEC9040`) |
| TSX-05 local vs computed vs inline | pass | pass | pass | pass | TSX-05 row (local snapshot vs JSX slot; declaration without initializer `OEC9042`) |
| TSX-06 conditions/zero | pass | pass | pass | pass | TSX-06 row (ternary/`&&`/null; non-JSX branch `OEC9042`) |
| TSX-08 unkeyed positions | pass | pass | pass | pass | TSX-08 row (unkeyed list admitted; non-inline mapper `OEC9042`) |
| TSX-09 reusable JSX values | pass | pass | pass | pass | TSX-09 row (JSX in expression → recipe references; unsupported recipe target `OEC9042`) |
| TSX-10 repeatable children | pass | pass | pass | pass | TSX-10 row (`props.children` projection; children on a component reference `OEC9042`) |
| TSX-12 events/callbacks | pass | pass | pass | pass | TSX-12 row (arbitrary handler closures admitted; `this` in handler `OEC9043`) |
| TSX-16 iterables | pass | pass | pass | pass | TSX-16 row (`.map` per-entry template; non-JSX mapper body `OEC9042`) |
| TSX-22 HMR/source locations | pass | pass | pass | pass | TSX-22 row plus `m03-sourcemap-parity.test.ts` (expression-level segments decode to authored positions through `@jridgewell/trace-mapping@0.3.31`) |

Security parity is recorded separately by `m03-security-parity.test.ts` for every
newly admitted expression position (direct element attribute, condition branch,
list template, JSX-in-expression recipe target), with class-vs-function findings
compared on OEC code + offending authored token where the class baseline has an
equivalent construct and an explicit `n/a (no equivalent construct)` record
where it does not.

**Not run in this section:** every browser/claim/codegen cell (`M`, `U`, `S`,
`K`, `D`, `F`, `B`, `P`) — those belong to M05+ and are not implied by these
results. M03 rows above are frontend parity evidence only; no G1/G2 record and
no Alpha16a exit claim is made here.

## M06 S2 recorded results — stateful hostless list

Evidence head: `74f7badc0` (LOCAL; PR #1738). Scope: the M06a admitted generator
shapes (conditions, lists incl. keyed reorder/insert/delete/unkeyed/multi/empty
root). **C+** = the production function frontend and the M05/M06 generator admit
the fixture; **C−** = a source-located diagnostic; **T+**/**T−** = the fixture
type-checks / is a type error (TypeScript is the authority). Real-browser
evidence is the recorded LOCAL chromium S2 run, not a release qualification.

| Case | T+ | T− | C+ | C− | Evidence artifact |
| --- | --- | --- | --- | --- | --- |
| TSX-06 conditions/zero | pass | pass | pass | pass | `generated-leaf.browser.test.ts` S2 condition toggle (branches replaced, no leak), `generated-leaf.test.ts` condition contract, matrix row in `m03-frontend-matrix.test.ts` |
| TSX-07 keyed movement | pass | pass | pass | pass | `generated-leaf.browser.test.ts` S2 keyed reorder (same `li` nodes, focus + selection preserved), `generated-leaf.sourcemap.test.ts` list placements |
| TSX-08 unkeyed positions | pass | pass | pass | pass | generator unit contract (index keys share the reconcile path); browser evidence is keyed only in M06a — unkeyed browser scenario is not claimed |
| TSX-09 reusable JSX values | pass | pass | n/a | n/a | **not run** — recipes/insertion sites are M06b (generator still fails closed) |
| TSX-10 repeatable children | pass | pass | n/a | n/a | **not run** — children projection is M06b (generator still fails closed) |
| TSX-23 one recipe inserted twice | pass | pass | n/a | n/a | **not run** — M06b (owner-isolation evidence) |
| TSX-26 projection deletion/cross-owner | pass | pass | n/a | n/a | **not run** — M06b/M07 lineage evidence |

**Not run in this section:** every browser/claim/codegen cell (`M`, `U`, `S`,
`K`, `D`, `F`, `B`, `P`) — those remain M05+/M13 and are not implied by the LOCAL
chromium S2 evidence. M06 is **not** claimed complete by these rows; M06b and
M07/M08 are pending.

## M06b S2b recorded results — owner isolation

Evidence head: `55aec15b9` (LOCAL; branch `alpha16a/m06b-owner-isolation`, PR
opened by the Lead). Scope: the M06b1a-1/-2 admitted generated composition
shapes — module-level component mounts with module-local component references
and per-read props, and one reusable-JSX recipe projected at two sites or
inserted twice with isolated owners, regions, DOM nodes and cleanups. **C+** =
the production function frontend and the M05/M06b generator admit the fixture;
**C−** = a source-located diagnostic (the generator's fail-closed shapes are
covered by the existing M06b1a-2 unit suite; no new negative fixture is added
here); **T+**/**T−** = the fixture type-checks / is a type error (TypeScript is
the authority). Real-browser evidence is the recorded **LOCAL chromium
`147.0.7727.15`** (Playwright default engine, `browser.version()` recorded by
the harness); it is not a release qualification.

| Case | T+ | T− | C+ | C− | Evidence artifact |
| --- | --- | --- | --- | --- | --- |
| TSX-09 reusable JSX values | pass | pass | pass | pass | `generated-leaf.browser.test.ts` M06b1b S2b "reusable JSX value: one recipe projected at two sites yields two independent copies" — one inline `createRecipe` + two `{chip}` insertion sites; mount delta `projections`/`regions`/`owners`/`rangeCleanups`/`lineageAccepted` +3 (one root + two sites), `nodes` +3, `subscriptions` +4; one tone write refreshes both copies and default `dispose()` keeps the region while closing all four subscriptions. T+/T− = `m03-frontend-matrix.test.ts` TSX-09 row; C+ = `generated-leaf.test.ts` M06b1a-2 emission contract (one `createRecipe`, one `insertRecipe` per site); C− = the frontend `OEC9042` TSX-09 row plus the generator's `OEIR_LEAF_UNSUPPORTED_RECIPE` fail-closed test |
| TSX-23 one recipe inserted twice | pass | pass | pass | pass | `generated-leaf.browser.test.ts` M06b1b S2b "one recipe inserted twice: isolated owners, regions and nodes, both refresh" — the same generated recipe inserted twice yields two projections with distinct `region`, `owner`, props record and DOM node; insertion delta `projections`/`regions`/`owners`/`nodes`/`rangeCleanups`/`subscriptions`/`lineageAccepted` +2 with `lineageRejected`/`unsubscribed`/`disposed` 0, and one signal write refreshes both copies. C+ = `generated-leaf.test.ts` M06b1a-2 same-recipe two-site contract; C− = the fail-closed shapes above (no separate TSX-23 negative fixture is claimed); T+/T− = recorded pass in the M06 S2 section at `74f7badc0` for the same admitted JSX-value grammar (`m03-frontend-matrix.test.ts` TSX-09 row is the frontend authority) |
| TSX-10 repeatable children | pass | pass | n/a | n/a | **not run — M06b2** — children projection still fails closed; no browser evidence |
| TSX-26 projection deletion/cross-owner | pass | pass | n/a | n/a | **not run — M06b2** — projection deletion through generated sites is not evidenced; the S2b lineage negatives below only assert the runtime-side coded rejections (see below) |

Disposal isolation (feeds TSX-23/TSX-27 disposal accounting, not a matrix row of
its own): the S2b "disposal isolation" scenario proves `dispose(true)` on one of
two live projections removes only its own region (`disposed` +1, `unsubscribed`
+1) while the other projection stays attached and keeps refreshing, and the
default `dispose()` keeps its DOM attached (the M04 disconnect/suspend contract)
while releasing its subscription (`disposed` +2, `unsubscribed` +2 total).

The S2b lineage scenario records the M04 fail-closed codes for the cross-owner
and dead-owner shapes: cross-owner insertion raises `OE_KERNEL_ROOT_NOT_OWNED`;
a disposed definition owner and a disposed projection site both raise
`OE_KERNEL_DISPOSED`; each attempt increments `lineageRejected` +1, allocates no
owner/region/DOM (`projections`/`regions`/`owners`/`nodes`/`rangeCleanups`/`subscriptions`
deltas 0) and leaves the parent untouched, while the definition owner and one of
its live descendants stay admitted (`lineageAccepted` +2). These are runtime-side
negative inputs to TSX-26, not a TSX-26 result — deletion remains M06b2.

**Not run in this section:** every SSR/claim column (`S`, `K`), the three-engine
qualification (`B`; M13), firefox/webkit, packed-consumer (`P`) and children
projection (TSX-10; M06b2) remain unclaimed. M06 is **not** complete by these
rows; M06b2 and M07/M08 are pending. LOCAL chromium only — no G1/G2 record and no
Alpha16a exit claim is made here.

## M06b2b recorded results — repeated children + unkeyed

Evidence head: `241c1eef7` (LOCAL; branch `alpha16a/m06b2b-children-evidence`,
merge head `32487fafb` includes the M06b2c generator fix from main `0ee78ec78`;
PR opened by the Lead). Scope: the M06b2a component children-projection mechanics
(`<Frame><Counter n={signal.value}/></Frame>` — one children recipe per reference
site passed as the plain `children` prop, one M04 projection region per
`{props.children}` site), the M06a unkeyed-list shape, and same-key keyed content
replacement. **C+** = the production function frontend and the M05/M06b
generator admit the fixture; **C−** = a source-located compile diagnostic is
produced (the children refusals are unit contracts, not new fixtures here);
**T+**/**T−** = the fixture type-checks / is a type error (TypeScript is the
authority). Real-browser evidence is the recorded **LOCAL chromium
`147.0.7727.15`** (Playwright default engine, `browser.version()` recorded by
the harness); it is not a release qualification.

| Case | T+ | T− | C+ | C− | Evidence artifact |
| --- | --- | --- | --- | --- | --- |
| TSX-10 repeatable children | pass | pass | pass | pass | `generated-leaf.browser.test.ts` M06b1b S2b "children projection: two sites build two independent instances that both refresh" — `<Frame>` projects `{props.children}` at TWO sites over one `App` children recipe: tags `div,p,p` in authored order, mount delta `projections`/`regions`/`owners`/`nodes`/`rangeCleanups`/`lineageAccepted` 3 (`subscriptions` 2, `lineageRejected` 0), ONE parent write refreshes both children in place, root detach dispose closes both subscriptions; plus "host-root children component without a recipe throws coded OEIR_LEAF_MISSING_CHILDREN" (host/root boundary, no DOM written). C+ = `generated-leaf.test.ts` M06b2a emission contract (one children recipe per ref site, one projection per `{props.children}` site); C− = the M06b2a coded refusals (`OEIR_LEAF_MISSING_CHILDREN`, `OEIR_LEAF_UNSUPPORTED_CHILDREN`, `OEIR_LEAF_RECIPE_CYCLE`, explicit `children=` prop → `OEIR_LEAF_UNSUPPORTED_COMPONENT`) and the frontend `OEC9042` TSX-10 row (`props.children` in an expression value) |
| TSX-26 projection deletion/cross-owner | pass | pass | pass | pass | `generated-leaf.browser.test.ts` M06b1b S2b "children projection: disposing one generated site leaves the sibling subtree live" — the harness exposes each generated `__oe_childrenProjectionN` handle (test-harness text transform; generator unchanged): generated site A `dispose(true)` removes only A's subtree (`disposed` +1, `unsubscribed` +1), site B stays attached and keeps refreshing, B's default `dispose()` keeps its DOM (`disposed` +2, `unsubscribed` +2 total); cross-owner/dead-owner projections fail closed with `OE_KERNEL_ROOT_NOT_OWNED` / `OE_KERNEL_DISPOSED` (`lineageRejected` +1 each, zero allocation), recorded in the M06b S2b section above |
| TSX-08 unkeyed positions | pass | pass | pass | pass | `generated-leaf.browser.test.ts` M06b1b S2b "unkeyed list: positional identity, authored order, insert/delete content, clean disposal" — `items.value.map((item) => <li>{item}</li>)` mounts empty, then `['a','b','c'] → ['a','b','c','d'] → ['b','d']` renders li texts exactly `['a','b','c']`, `['a','b','c','d']`, `['b','d']` (the M06b2c entry-local refresh re-renders positionally reused items; unkeyed means positional identity, DOM node identity is NOT claimed), updates add no projections, emptying keeps the `<ul>` anchor, detach dispose closes the one list subscription (`disposed` 1, `unsubscribed` 1). C+ = the M06a list emission contract; C− = the M03 TSX-08 row (`OEC9042`, non-inline mapper) and the frontend/compiler refusals already recorded there. **This row supersedes the M06 S2 section's "unkeyed browser scenario is not claimed" note.** Same-key keyed content replacement (`key={item.id}`, stable ids, changed label: node identity preserved, `['A','B'] → ['A2','B']`, no entry recreated) is recorded as TSX-04-adjacent supporting evidence below; the TSX-04 row itself is not claimed here |

The children-projection evidence runs over the real M04 runtime bundle (no
stubs): the harness injects the generated module, mounts the generated root
factory, and asserts the `runtimeProbe` deltas above around every action. The
deletion-isolation scenario's `window.__oeChildrenProjections` exposure is a
test-harness transformation of the injected module text (mirroring the existing
factory extraction), not a generator emission.

The unkeyed and same-key scenarios above run on the post-M06b2c generator (the
M06b2c fix makes zero-reactive-dependency entry-local slots register a refresh
closure on the entry collector, so `update(next)` re-renders them for unkeyed
positional reuse and same-key keyed replacement); the previously recorded
stale-content observation is fixed and is not a pass claim for TSX-04.

**Not run in this section:** every SSR/claim column (`S`, `K`), the three-engine
qualification (`B`; M13), firefox/webkit, the TSX-04 matrix row, packed-consumer
(`P`) and production wiring remain unclaimed. M06 completion itself is recorded in
the progress ledger by the Lead, not by this evidence section. LOCAL chromium only
— no G1/G2 record and no Alpha16a exit claim is made here.

## M07-1 recorded results — composition / repeated-insertion claim order

Scope: leaf-scope **K (Claim)** only. The claim input is the generated mount
tree after `dispose(false)`, or the same nodes. This is not SSR→claim. The
harness is a Node DOM shim (`generated-leaf.order.test.ts`). Qualification:
非浏览器资格. M07-1 is signed off on
`ac8c218614e2d4749435c51edf3eaf15eb65f6fd`. This annex stays the Node DOM shim
record. It does not fill TSX-18 or TSX-30. Grid cells above stay `R`.

| Case | K (leaf scope only) | What this annex records | What it does not record |
| --- | --- | --- | --- |
| TSX-23 one recipe inserted twice | leaf-scope partial, 非浏览器资格 | `generated-leaf.order.test.ts`: `const item = <span><b>x</b><i>y</i></span>` inserted twice. Mount writes two spans; each span's children are `oe:r:0`, `b`, `oe:/r:0`, `oe:r:1`, `i`, `oe:/r:1`, with no nested directory. Claim adopts those two spans in that order as two projections with distinct owners and regions. `dispose(true)` of the first projection removes only the first span; the second span keeps its marker order. A second shape (`<span>x<i>y</i></span>` twice) claims each interior as text then `i`, with no `oe:r:` markers; swapping the first span's children throws `OEIR_LEAF_CLAIM_MISMATCH` and leaves the second span's order in place. | M06 mount browser evidence is not transferred. No SSR column, no browser, no three-engine `B`, no packed consumer. Not the full TSX-23 row. |
| TSX-10 repeatable children | leaf-scope partial, 非浏览器资格 | `Frame` projects `{props.children}` into `section` and `aside`. `Repeat` passes one children recipe (`<b>{label.value}</b><i>y</i>`). After claim, each site's children stay `b` then `i`, on distinct owners and regions, and the node identities match the mount. `label.value = 'z'` updates both texts and does not change order or identity. `dispose(true)` of the section projection empties only that site; the aside keeps `b` then `i`, and a later write updates only the aside. | Not SSR→claim. Not the full TSX-10 row. No browser qualification. |
| TSX-09 reusable JSX values | leaf-scope partial, 非浏览器资格 | `Mixed` mounts `<b>b</b>{chip}<Child text="k" /><u>u</u>` with `const chip = <i>c</i>`. Mount and claim child order are both `b`, `i`, `em`, `u`, and the text values are `b`, `c`, `k`, `u`. The chip claim is its own projection (distinct owner and region) and adopts the same `i` node the mount inserted. | One insertion among static siblings and a component reference. Not the two-site reusable-value row (that claim/order note is TSX-23 above), not SSR, not a browser. Not the full TSX-09 row. |
| TSX-01 roots/fragments/empty | leaf-scope partial, 非浏览器资格 | The adversarial shape `<div><p>a</p><section><><div><b>x</b><i>y</i></div></></section></div>` mounts one directory layer (`oe:r:0` / `oe:r:1` and the matching close comments). Claim consumes ordinals 0 then 1. The section's only child is the inner div, whose children are `b` then `i`, and `nestedMarkers` of the directory parent is empty. Wrapping that component in another `<div><Adversarial /></div>` keeps the same single marker layer on the inner div. | Not the full TSX-01 row (empty output, multi-root without a directory, SSR). Not a re-count of the #1753 clearance source test. Not TSX-18 or TSX-30. |

## M07-2 recorded results — browser clean-path claim

Scope: leaf-scope browser evidence only. Status: **signed off on
`70eb2381cab2ef238903cb583f3925976206e901`**. This annex does not fill any
grid cell, does not mark TSX-18 or TSX-30 passing, and is not an M07 exit or
an Alpha16 sign-off. Official
`generated-leaf.order` / `generated-leaf.directory` stay a Node LOCAL regression
gate and are not this slice's browser evidence. M05/M06 mount suites and the
M07-1 Node DOM shim are not transferred as a browser pass. Skip / NOT RUN is
not a pass. CI green is not browser qualification.

Qualification: **browser qualification (chromium 147.0.7727.15, LOCAL)**.
Playwright `browser.version()` on this run is `147.0.7727.15`. Firefox and
WebKit are M13 and are not a gate. Artifact:
`packages/compiler/__tests__/semantic-ir/generated-leaf.claim.browser.test.ts`.

Claim input for the four frozen shapes is the generated mount tree after
`dispose(false)`. That is not SSR→claim. The synchronous leaf path is
「服务端 HTML 字符串 → 生成叶 claim」: the server constructor returns the HTML
string `<p id="leaf">seed</p>`, the browser parses that string, and the
generated leaf claims it. The generated module does not contain `__h(`.

Claim-period first writes compare the current DOM to the value that would be
written and skip the DOM API when they are equal. Mount writes stay
unconditional. A later signal delivery shares the claim refresh body only as
an implementation coupling. This annex does not accept update-period 0
mutation, mismatch recovery, or reseeding. An unequal value still writes; it
does not throw.

| Case | K (leaf scope only) | What this annex records | What it does not record |
| --- | --- | --- | --- |
| TSX-23 one recipe inserted twice | leaf-scope browser qualification (chromium 147.0.7727.15, LOCAL), not a grid fill | The same recipe `<span><b>x</b><i>y</i></span>` inserted twice, and the flat shape `<span>x<i>y</i></span>` inserted twice. After a successful claim, author order, node identity, and two independent owners/regions still hold. `dispose(true)` of the first projection removes only that span. A MutationObserver on the observation root (`childList` / `characterData` / `attributes`) records 0 product mutations during the claim. | Not SSR→claim. Not the full TSX-23 row. Not TSX-18 or TSX-30. M06 mount evidence is not transferred. |
| TSX-10 repeatable children | leaf-scope browser qualification (chromium 147.0.7727.15, LOCAL), not a grid fill | `Frame` projects `{props.children}` into `section` and `aside`. After a successful claim each site stays `b` then `i` on a distinct owner and region, and the node identities match the mount. Each site subscribes to `label` exactly once (probe delta 2, site deltas `[1, 1]`). `dispose(false)` closes those subscriptions and leaves the DOM. 0 product mutations during the claim. | Not SSR→claim. Not the full TSX-10 row. Not a signed-off duplicate-subscription exit. Not TSX-18 or TSX-30. |
| TSX-09 reusable JSX values | leaf-scope browser qualification (chromium 147.0.7727.15, LOCAL), not a grid fill | `Mixed` claims `<b>b</b>{chip}<Child text="k" /><u>u</u>` as `b`, `i`, `em`, `u` with texts `b`, `c`, `k`, `u`. The chip projection keeps a distinct owner and region and the same `i` node. 0 product mutations during the claim. | Not the full TSX-09 row. Not SSR→claim. Not TSX-18 or TSX-30. |
| TSX-01 roots/fragments/empty | leaf-scope browser qualification (chromium 147.0.7727.15, LOCAL), not a grid fill | The adversarial shape and one wrapping composition. Claim consumes directory ordinals 0 then 1, the inner children stay `b` then `i`, `nestedMarkers` is empty, and the wrapping composition keeps that single marker layer. Author order and node identity hold. 0 product mutations during the claim. | Not the full TSX-01 row. Not SSR→claim. Not TSX-18 or TSX-30. |
| input / focus / selection | leaf-scope browser qualification (chromium 147.0.7727.15, LOCAL), not a matrix row | Static `<input id="field" value="hello" />`. Focus and `setSelectionRange(1, 4)` are set before claim. After a successful claim it is the same node, focus and selection are preserved, and the 0-mutation rule holds. | M06 keyed-reorder mount-period focus evidence is not transferred. Not an update-period mutation acceptance. |
| synchronous leaf | leaf-scope browser qualification (chromium 147.0.7727.15, LOCAL), not a grid fill | Fixture `export function Leaf(props: { name: string }) { return <p id="leaf">{props.name}</p>; }`. Path: 「服务端 HTML 字符串 → 生成叶 claim」. Seed string `<p id="leaf">seed</p>`, then `props.name = 'next'`. Claim of the equal seed skips the text write and still subscribes once; `dispose(false)` closes that subscription. | Not SSR→claim. Not TSX-18 or TSX-30. |

## M07-4 recorded status — bounded mismatch recovery

Status: **signed off** on `c4bff6dfc7efbdf2d5ad65442b82f1ccd4b3bb20`. This note
does not fill any grid cell, does not mark TSX-18 or TSX-30 passing, and is
not an M07 exit, not the M07-5 protocol record, and not an M08 SSR→claim
result. The M07-2 chromium clean-path is not transferred as this slice's
recovery pass.

ADR-0175 D-1 for a directory claim: a failed claim releases the reservation,
rolls back tombstones and the success cursor committed in that attempt, and
releases those owners. Borrowed nodes are not deleted. A dynamic write that
already happened may stay. A directory claim that commits every declared
range stays permanent, including after `dispose`. The evidence file is
`packages/element/__tests__/compiled-runtime/static-sibling-ranges.test.ts`.
Qualification for that suite is 非浏览器资格 (Node DOM shim). Firefox and
WebKit remain M13. Skip / NOT RUN is not a pass. CI green is not this
slice's qualification.

## M07-5 recorded status — protocol record

Status: **signed off on `b82e63bdfa1794897e9ddf1ef32c262f48368883`** (owner decision 2026-11-12; see the progress
ledger §4.3/§4.4). This note still fills no grid cell and does not mark TSX-18
or TSX-30 passing: those leaf-scope cells moved to M08 with the generated-leaf
SSR producer they require (progress ledger §4.3). There is no generated-leaf
SSR producer and no permitted seed-state compare.

ADR-0175 D-2 suppresses unconsumed `oe:r:` / `oe:/r:` markers on a pure-mount
tree. A tree that emits a claim function still carries the marker pair.
Generated-leaf static attribute seed is an ordered exact set, compared after HTML ASCII case folding. Structural
mismatch is an `OpenElementError` carrying the internal identity
`OEIR_LEAF_CLAIM_MISMATCH` (not a member of the exported `RuntimeErrorCode`
catalogue, and no public snapshot change); it is not the directory code. The claim path requires
the HTML namespace (XHTML URI). The directory exact-set, case labels, and
namespace checks are unchanged. The record is
[m07-5-protocol-record.md](./m07-5-protocol-record.md).

TSX-18 and TSX-30 leaf-range cells: the protocol above is a 非浏览器资格
(Node DOM shim, LOCAL) comment on the leaf claim surfaces. The grid cells
stay `R`. They are not passing, and they are **M08 obligations** (progress
ledger §4.3, 2026-11-12): the matrix `K`/`S` columns require SSR DOM, so a
legal leaf cell cannot be produced before the M08 SSR producer. SSR→claim is
not done.

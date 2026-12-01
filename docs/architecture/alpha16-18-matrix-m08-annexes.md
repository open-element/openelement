---
status: active
topic: Semantic evidence grid — M08 annexes
summary: Recorded M08 slice evidence — SSR producer, text boundary, condition, list and input/void — for the Alpha16–18 semantic test matrix; an annex of the active evidence grid.
---

# Alpha16–18 semantic test matrix — M08 annexes

Annex of [the Alpha16–18 semantic test matrix](./alpha16-18-semantic-test-matrix.md): the legend, grid and evidence rules live on the matrix page; this page records the M08 slice results. None of these annexes is an M08 exit.

## M08-1b recorded results — dynamic SSR producer (Node + chromium parse → claim)

Scope: leaf-scope **S (SSR)** producer notes and one **K (Claim)** vertical. Status:
**not signed off as an M08 exit and it fills no grid cell.** The grid cells above
stay `R`; TSX-18 and TSX-30 are not passing. This is not per-phase equivalence
(M08-3), not claim negatives (M08-4), and not a filled matrix row (M08-5).

Qualification: **Node DOM shim (LOCAL)** for the producer contract, and
**browser qualification (chromium 147.0.7727.15, LOCAL)** for the parse → claim
vertical. Firefox and WebKit remain M13 and are not a gate. Skip / NOT RUN is
not a pass, and CI green is not this slice's browser qualification. Artifact:
`packages/compiler/__tests__/semantic-ir/generated-leaf.ssr-dynamic.test.ts`,
with the static producer suite `packages/compiler/__tests__/semantic-ir/generated-leaf.ssr.test.ts`.

The claim input on this path is the generated `__ssr()` string: produced in
Node by the emitted function, parsed by the browser, then adopted by the
generated claim. It is never a generated mount tree. The producer emits the
same lowered records the mount consumes, so no second evaluation model exists:
`<Name>__ssr(props, host)` is one-shot request-time evaluation that allocates no
owner, scope, subscription, DOM, cleanup or `onConnect`.

| Case | S / K (leaf scope only) | What this annex records | What it does not record |
| --- | --- | --- | --- |
| TSX-01 roots/fragments/empty | leaf-scope S note, 非浏览器资格 | Static roots and fragments serialize in authored order; a static sibling directory inside a component that also has a dynamic slot keeps its paired `oe:r:<ordinal>` / `oe:/r:<ordinal>` comments, and the chromium vertical parses that string and claims it with 0 claim-period mutations. | Not the full TSX-01 row. No empty-root or void-element producer, no update-period claim. |
| TSX-02 signal/computed | leaf-scope S note, 非浏览器资格 | `{count.value}` and `{doubled.value}` are read at request time: mutating the signal changes the next call's bytes. In chromium the parsed string claims unmutated, and a later signal write refreshes the claimed text, attribute and boolean slots. | Not the full TSX-02 row. No update-period zero-mutation acceptance, no multi-engine `B`. |
| TSX-03 props/destructuring | leaf-scope S note, 非浏览器资格 | A props getter is read once per slot (the probe counts one read), a component-local snapshot is evaluated once, and a missing host binding keeps the mount identity `OEIR_LEAF_MISSING_VALUE: <name>`. | Only the admitted named props parameter is covered. Not the full TSX-03 row. |
| TSX-18 SSR seed/claim fidelity | leaf-scope S + K vertical, single engine | The dynamic producer bytes, their parse, and the claim's adoption of those nodes on the listed shapes (text, attribute, boolean, plus a static directory beside a dynamic slot). | **Does not fill TSX-18.** No permitted-seed-state compare, no per-phase equivalence, no claim negatives, no duplicate-subscription account, no firefox/webkit, no update-period result. |
| TSX-30 repeated instances SSR/claim | not recorded | — | No repeated-instance server→claim shape was produced by this slice; the row stays `R`. |

**M08-2 residuals (explicit, not complete).** These are open work, not accepted
results:

1. **Adjacent text slots.** Authored `{a}: {b}` serializes correctly, but a real
   HTML parser coalesces the three authored text slots into one `Text` node. The
   claim walks one node per authored slot and therefore cannot adopt that string
   (`OEIR_LEAF_CLAIM_MISMATCH`). Only the producer bytes are asserted today.
2. **Nullish text slot.** A `null`/`undefined` dynamic text serializes to no
   bytes, and the parser then produces no `Text` node where the mount creates an
   empty one. Claiming that string is the same open boundary.
3. **Permitted seed-state compare** is not implemented.
4. **Per-phase equivalence** (mount bytes vs SSR bytes per phase) is not
   measured; the M08-1a/1b pairing is one string against one mount serialization
   on the recorded shapes.
5. **Claim negatives** for the SSR string (structural mismatch, rollback) are
   not produced by this slice.
6. **Cross-engine `B`** is not claimed; chromium only.
7. **No producer** is emitted for lists, component references, insertion
   sites, children projections, `property` channels or void elements — absence,
   not a pass. Conditions now have a producer only for the branch shapes the
   condition annex records; the list/component/property/void absence is
   unchanged.

**Source-map correction recorded here.** The audit of the dynamic producer found
a pre-existing chunk-offset defect: offsets were counted in `lines` array
elements, but one multi-line lowered expression is a single element containing
real newlines, so every later chunk drifted by the embedded-newline count. In
the multi-line fixture the claim placement pointed one line above its expression
(pre-existing since M05b) and the new SSR block two lines above. `generate.ts`
now tracks physical generated lines for `push`/`pushParts` and for the
`claimShift` / `ssrShift` / `lineOffset` offsets. The consumer test
`every placement points at the generated line that carries its lowered text`
(`packages/compiler/__tests__/semantic-ir/generated-leaf.sourcemap.test.ts`)
anchors on the emitted module instead of the placement's own coordinates: it is
red on the pre-fix generator and green after. This annex's map statement covers
that property only; it is not a claim about any other editor consumer.

## M08 text-boundary recorded results — dynamic-text pair (Node + chromium)

Scope: leaf-scope **S (SSR)** and **K (Claim)** notes for dynamic text only.
Status: **not signed off as an M08 exit and it fills no grid cell.** The grid
cells above stay `R`; TSX-18 and TSX-30 are not passing. This is not full
SSR→claim parity (M08-2), not per-phase equivalence (M08-3), not claim
negatives (M08-4) and not a filled matrix row (M08-5).

Evidence at the review-closed head `eb82e0178` (clean worktree): the
text+condition+review focused group is **12 files / 208 tests passed**, the
text browser file is **11/11**, the condition review file is **4/4**, and the
Custom Element shell file is **21/21**. The earlier Lead run of 44/44 is
superseded for committed-head status by these runs. The baseline of this annex is the last merged slice,
`df17534db` (M08-1b, PR #1767). Qualification: Node contract plus
**chromium 147.0.7727.15, LOCAL**.
Firefox and WebKit remain M13. Skip / NOT RUN is not a pass, and CI green is
not this slice's browser qualification. Artifacts:
`packages/compiler/__tests__/semantic-ir/generated-leaf.text-boundary.test.ts`
(Node), `generated-leaf.text-boundary.browser.test.ts` (Chromium), and the
element-level marker and text-slot-invariant suites.

The claim input is the generated `__ssr()` string: produced in Node, parsed by
the browser, then adopted by the generated claim. It is never a generated
mount tree. Each dynamic text slot carries the standard
`<!--oe:t:<n>-->TEXT?<!--oe:/t:<n>-->` pair; the pair is value-independent and
an empty value is two adjacent comments. The claim walks
`start, [0..1 Text], end` on a `{ node }` cursor with a one-position marker
check, and it performs no DOM write while walking. The protocol is recorded in
[the M08 text boundary record](./m08-text-boundary.md).

| Case | S / K (leaf scope only) | What this annex records | What it does not record |
| --- | --- | --- | --- |
| TSX-01 roots/fragments/empty | leaf-scope S + K note, LOCAL | Static adjacent text is one run in mount and SSR; an empty dynamic slot is two adjacent comments; a claim whose parsed values equal the client values has 0 claim-period mutations. | Not the full TSX-01 row. No update-period 0-mutation acceptance, no cross-engine `B`. |
| TSX-02 signal/computed | leaf-scope S + K note, LOCAL | The producer reads the signal/computed at request time and changes the next call's bytes; the parsed pair is claimed and a later signal write changes only that slot's Text. An empty slot is filled lazily on update. | Not the full TSX-02 row. No per-phase equivalence and no duplicate-subscription account for the stateful list. |
| TSX-03 props/destructuring | leaf-scope S + K note, LOCAL | A props getter is still read once per slot; an empty slot claims without a Text and the lazy writer creates at most one. | Only the admitted props shapes. Not the full TSX-03 row. |
| TSX-18 SSR seed/claim fidelity | leaf-scope S + K vertical, single engine | Pair bytes, parser node shape, the `{ node }` cursor, the lazy empty slot and the restricted-context refusal on the listed dynamic-text shapes. | **Does not fill TSX-18.** No permitted seed-state compare, no full per-phase equivalence, no full claim-negative set and no update-period result. |
| TSX-30 repeated instances SSR/claim | not recorded | — | No repeated-instance server→claim shape was produced by this slice; the row stays `R`. |

**M08-1b residual update.** Residuals 1 (adjacent text slots coalesce) and 2
(nullish text slot emits no Text node) in the M08-1b annex above are superseded
for a claimable dynamic text slot by the standard pair: the pair keeps the slot
identity in the bytes and the claim consumes `start, optional Text, end` instead
of one node per authored slot. They remain open only for shapes this slice does
not produce. Residuals 3–7 (permitted seed-state compare, per-phase equivalence,
claim negatives, cross-engine and the absent list/component/reference/
insertion-site/children/property/void producers) remain open; the condition
producer covers only the admitted branch shapes recorded in the condition annex
below. M08 is not complete; the list slice is recorded in the last annex, but
the list milestone is not an exit.

**Failure and wire boundaries recorded here.** A structural negative observed
before phase 2 writes nothing; the browser test also records a composition
failure after an earlier child slot's lazy insert, where `dispose(false)`
releases resources but keeps borrowed DOM and the inserted Text. That is
non-transactional, not a byte rollback. The old server-constructor `__h`/`__t`
string is pair-free and is refused with `OEIR_LEAF_CLAIM_MISMATCH`; no adapter
was added and `server-component.ts` is untouched. This is an internal M08 wire
change, not a production rollback. A value the parser normalizes (CR/NUL) is a
legitimate first claim write, not 0 mutation.

## M08 condition recorded results — `oe:when` / `oe:/when` (Node + chromium)

Scope: leaf-scope **S (SSR)** and **K (Claim)** notes for conditions only.
Status: **not signed off as an M08 exit and it fills no grid cell.** The grid
cells above stay `R`; TSX-18 and TSX-30 are not passing. This is not full
SSR→claim parity (M08-2), not per-phase equivalence (M08-3), not claim
negatives (M08-4), not a filled matrix row (M08-5), and it does not start the
list milestone.

Evidence: the condition and text slices land in one consolidation whose
review-closed head is `eb82e0178`. Qualification is Node contract plus
**chromium 147.0.7727.15, LOCAL**; Firefox and WebKit remain M13. Skip / NOT
RUN is not a pass. Artifacts:
`packages/compiler/__tests__/semantic-ir/generated-leaf.claim-condition.test.ts`
(Node), `generated-leaf.claim-condition.browser.test.ts` (Chromium),
`packages/element/__tests__/compiled-runtime/condition-wire.test.ts` (wire), and
the Custom Element vertical in `generated-element.shell.test.ts` (21/21).

The wire is the existing `oe:when` start marker plus the fixed `oe:/when` end
marker. There is no branch id and no ordinal; `parseWhenMarker` accepts exactly
the two fixed values, and the text parser never accepts them. Mount emits
`anchor + branch + end`; SSR evaluates the test once per call and emits the
selected branch chunk between the markers with ordinals restarting at 0; the
claim asserts one start/one end, evaluates the same test once, adopts the
selected client branch and moves writes/subscriptions to phase 2.

| Case | S / K (leaf scope only) | What this annex records | What it does not record |
| --- | --- | --- | --- |
| TSX-06 conditions/zero | leaf-scope S + K note, LOCAL | Ternary branches with static elements; false→true→false replaces only the branch; anchor/end node identity is stable; equal seed has 0 claim-period mutations. | Not the full TSX-06 row. No three-engine `B`, no update-period 0-mutation acceptance and no per-phase equivalence. |
| TSX-01 roots/fragments | leaf-scope S + K note, LOCAL | A condition nested in an element root claims the selected branch through the shared `{ node }` cursor; branch text/attribute slots use the admitted shapes. | Not the full TSX-01 row. Nested condition/list/component-ref/property branch shapes remain mount-only. |
| TSX-02 signal/computed | leaf-scope S + K note, LOCAL | The condition test is evaluated once per SSR call and once at claim; a later branch toggle replaces the branch without touching the anchor/end. | No computed-specific matrix row; no duplicate-subscription account for lists (list not started). |
| TSX-03 props/destructuring | leaf-scope S + K note, LOCAL | The Custom Element shell passes its per-read props record through `propsChanged`; `el.ok = false/true` toggles the claimed branch after reconnect. | Only the admitted boolean/primitive prop shape. Not the full TSX-03 row. |
| TSX-18 SSR seed/claim fidelity | leaf-scope S + K vertical, single engine | `__ssr` condition bytes → real parser → generated claim with anchor/branch/end identity; server-empty branch insertion is recorded as non-clean; server/client mismatch and a stripped end fail closed without deleting borrowed DOM. | **Does not fill TSX-18.** No permitted seed-state compare, no full per-phase equivalence and no full claim-negative set. |
| TSX-30 repeated instances SSR/claim | not recorded | — | No repeated-instance condition server→claim shape was produced; the row stays `R`. |

**Independent-review closure (B1/B2/B3).** B1 evaluates a component-local
snapshot once before the claim walk (no TDZ); B2 commits shared-cursor
activation only after the cursor owner's final structure check, so a late
enclosing mismatch opens no subscription, writes no DOM and performs no
server-empty insert while claim owners are still disposed and borrowed nodes
kept; B3 keeps branch-builder refresh functions in their own function scope so
a keyed-entry `update(next)` does not throw `__oe_refreshN is not defined`.
`generated-leaf.condition-review.browser.test.ts` is the real-Chromium RED→GREEN
evidence (4 tests, LOCAL). This is still a slice record, not an M08 exit.

**Explicit boundaries.** Only the previously admitted branch shapes are
claimable: static elements, static text, dynamic-text pairs and attributes. A
nested condition, list, component reference, insertion site, children
projection or `property` channel inside a branch stays mount-only, as does a
condition under a restricted parser context (the text context scan descends the
branch and refuses with `OEIR_LEAF_UNSUPPORTED_TEXT_CONTEXT`). The list
milestone (`oe:/each`, keys, list claim/refresh/SSR) is not started. Condition
SSR still reads `host.bindings[name]` directly; there is no request-scoped
`props`/`bindings` lifecycle, no composition SSR and no production wiring.
`runUntracked` is a built-in-engine escape, not an arbitrary-engine capability.
The M08 exit is not claimed, including for the list annex below.

## M08 list recorded results — `oe:each` / `oe:k:` / `oe:/each` (Node + chromium)

Scope: leaf-scope **S (SSR)** and **K (Claim)** notes for the keyed list only.
Status: **not signed off as an M08 exit and it fills no grid cell.** The grid
cells above stay `R`; TSX-18 and TSX-30 are not passing. This is not full
SSR→claim parity (M08-2), not per-phase equivalence (M08-3), not claim
negatives (M08-4), not a filled matrix row (M08-5), and it does not make the
list milestone an exit.

Evidence: the list slice lands after the merged M08 text/condition consolidation
(`431f1df59`, PR #1769; reviewed head `112037daa`, tree-equal). Qualification is
Node v24.18.0 plus **chromium 147.0.7727.15, LOCAL**; Firefox and WebKit remain
M13. Skip / NOT RUN is not a pass. Artifacts:
`packages/compiler/__tests__/semantic-ir/generated-leaf.claim-list.test.ts`
(15 tests, Node), `generated-leaf.claim-list.browser.test.ts` (10 tests,
Chromium), `packages/element/__tests__/compiled-runtime/list-key.test.ts`
(41 tests) and `list-wire.test.ts` (14 tests). The permitted seed state is
classified by the single definition in
[the list wire record](./m08-list-wire.md) §4.1: the equal S2 seed is clean;
a different dynamic value is a permitted activation write recorded as
non-clean. The S2 acceptance vertical also has an independent source-map
consumer test (authored positions decoded through
`@jridgewell/trace-mapping@0.3.31`, not through the placement ledger alone).
This annex does not turn those slice results into an exit.

The wire is the existing `oe:each` anchor plus one fixed list-level `oe:/each`
tail and exactly one `oe:k:<token>` per entry; there is no per-entry end marker.
Tokens are canonical: `s:` is UTF-8 lowercase hex, `n:` is the finite
`String(value)` spelling (`-0`→`0`), `b:` is `0`/`1`; `isCanonicalListKeyToken`
checks spelling without decoding. An unsupported key throws the internal
`OEIR_LEAF_UNSUPPORTED_KEY`; mount alone writes the mount-only `u`, SSR never
does, and claim rejects it. Duplicate keys keep mount's used-set semantics and
are **legal** on the wire: SSR emits one marker per item, and `entrySeedMismatch`
applies S1 (unsupported client key), S2 (wire multiplicity above the client
count) and S3 (wire key with no client item) before any write. The Nth
occurrence of a token is assigned to the Nth client occurrence, so duplicate
identities are distinct and a cross-key reorder keeps each token group's
occurrence order while the groups move as blocks.

Claim verify is read-only: anchor, every entry marker/template adoption, end,
one items evaluation and one key evaluation per item, then the seed predicate.
Activation, subscriptions and the strict sync run only from the phase-2 queue
after the enclosing structure check; a late enclosing mismatch opens nothing
and deletes no borrowed node. An equal seed is 0-mutation; a server-empty (or
client-more) insert is explicitly non-clean and reported as such. A claimed
update preflights every key and never writes `u`, so an unsupported key fails
closed with the previous DOM, owners, entries and subscriptions intact and the
next legal value recovers.

The claim checks the **parsed** tree at fixed positions. A marker removed or
altered in a parser-preserved way fails closed; an EOF truncation the parser
repairs into the same legal comment (`<!--oe:/each` at EOF) is structurally
indistinguishable from the producer's DOM and is not detectable here. Raw-byte
and transport completeness belong to the HTTP/build boundary; this slice adds no
sentinel and makes no original-byte claim (B3).

| Case | S / K (leaf scope only) | What this annex records | What it does not record |
| --- | --- | --- | --- |
| TSX-07 keyed movement | leaf-scope S + K note, LOCAL | SSR emits one key marker per item in authored order; claim matches by token and the existing minimal-move placement moves the same `<li>` and marker nodes on reorder, keeping entry identity and per-entry subscriptions. | Not the full TSX-07 row. No three-engine `B`, no per-phase equivalence and no update-period 0-mutation acceptance. |
| TSX-08 unkeyed positions | leaf-scope S + K note, LOCAL | An unkeyed list uses the positional `n:<index>` token; SSR→parse→claim keeps same-position identity with 0 claim-period mutations, then insert (`n:2`) and shrink-to-one (`n:0`) update in place. | Not the full TSX-08 row. No three-engine `B`; positional identity only. |
| TSX-04 keyed props replacement | leaf-scope note only, LOCAL | A same-key replacement keeps the seeded `<li>`/marker identity and updates the entry-local dynamic text in place; no entry is recreated. | Adjacent supporting evidence only; the TSX-04 row is not claimed. |
| TSX-06 conditions/zero | leaf-scope note only, LOCAL | The S2 target puts the condition as a **sibling** of the list; the condition claim/SSR is recorded in the annex above. | Entry-internal conditions remain mount-only; not the full TSX-06 row. |
| TSX-18 SSR seed/claim fidelity | leaf-scope S + K vertical, single engine | The list producer bytes, their real-parser parse, the read-only verify and phase-2 activation, equal-seed 0 mutation, duplicate multiplicity, the fail-closed wire-more/`u` negatives, and the permitted-seed classification (equal clean; unequal write non-clean) defined in [the list wire record](./m08-list-wire.md) §4.1. The input/void annex below adds a real `<input>` SSR→claim vertical. | **Does not fill TSX-18.** No full per-phase equivalence, no full claim-negative set, no source-located claim diagnostics, no duplicate-subscription account for all matrix rows. |
| TSX-30 repeated instances SSR/claim | not recorded | — | No repeated-instance list server→claim shape was produced; the row stays `R`. |

**Explicit entry-composition boundary.** A nested condition, nested list,
component reference, insertion site, children projection or `property` channel
inside an entry template keeps the whole component mount-only with no module
diagnostic. A list inside a reusable-JSX element recipe is held mount-only by
the `treeHasList` gate until it has a real consumer test of its own. A list
under a restricted parser context is refused the same way. The actual M08 target
— the authored S2 Board with the condition as a sibling of the list — is
reachable; entry-internal condition support is not required by this slice.

## M08 input/void recorded results — canonical `VOID_TAGS` (Node + chromium)

Scope: leaf-scope **S (SSR)** and **K (Claim)** notes for canonical void
elements, centred on a real static `<input>`. Status: **not signed off as an
M08 exit and it fills no grid cell.** The grid cells above stay `R`; TSX-18 and
TSX-30 are not passing, and this is not M08-2 parity, M08-3 per-phase
equivalence, M08-4 claim negatives or M08-5 matrix rows.

The canonical void set has one owner, `@openelement/protocol/void-tags`
(`VOID_TAGS`, 14 tags: `area base br col embed hr img input link meta param
source track wbr`). Both the static and the dynamic producer emit a void
element as `<tag` + attributes + `>`, with no close tag and no children; an
authored void child is the existing source diagnostic `OEC9013` (same code and
message as the class path — this slice reuses it, it does not add a code), and
a model that bypasses source admission fails the producer closed with
`OEIR_LEAF_UNSUPPORTED_VOID_CHILDREN` instead of dropping children. Static
attributes keep the shared `escapeAttrValue`/`unsafeStreamFrameAttribute`
contract; dynamic attributes keep `attributeValueOf`, `assertSafeUrlAttribute`
and `escapeAttrValue`; no second escape or coercion table is added. The
`property` channel stays unadmitted: `<input value={props.value} />` remains
mount-only with no `__claim` and no `__ssr`.

Evidence (LOCAL; Node v24.18.0 + chromium 147.0.7727.15):
`packages/compiler/__tests__/semantic-ir/generated-leaf.input-ssr.test.ts`
(13 Node contract tests: all 14 tags, exact attribute order/escaping, dynamic
attribute/boolean, missing binding, unsafe URL/name, void children diagnostic,
producer fail-closed guard, `property` absence) and
`generated-leaf.input-ssr.browser.test.ts` (3 Chromium tests: Node bytes →
real parser → pre-claim `value`/focus/selection edit → claim; 0 claim-period
mutation, same node, live value/focus/selection preserved, the `value`
attribute and `defaultValue` still the server seed; reordered static attributes
fail closed). The existing `generated-leaf.ssr.test.ts`,
`generated-leaf.ssr-dynamic.test.ts` and
`generated-leaf.claim-condition.test.ts` are extended for the void shape.

Not proved by this annex: the directory+void combination in a browser (Node
structure only); browser-driven `checked` editing; the pre-existing
`defaultChecked` plain-attribute classification gap (unchanged by this slice);
full M08-2 parity (the entry-internal condition/list/composition shapes and the
component-reference/insertion-site/children-projection producers are still
absent); M08-3/4/5 and the TSX-18/TSX-30 rows; Firefox/WebKit/M13, production
wiring, the packed consumer, ABI and release.

## M08 recorded results

Scope: the M08 exit evidence, as the per-cell record behind the TSX-18 and
TSX-30 rows. Status: **signed off by the M08 exit record (2026-11-13)**;
LOCAL only — chromium `147.0.7727.15` (Playwright `browser.version()`) plus Node
`v24.18.0`. Not M13, not a packed consumer, not production wiring.

The rows fill exactly these cells: TSX-18 `C+`, `S`, `K`, `U`, `D`, `F`;
TSX-30 `C+`, `S`, `K`, `D`. `T+`/`T−`/`C−` for both rows, `B` (M13), `P`
(M12) and TSX-30's `F` stay `R`; the reasons are in
[the closeout record](https://github.com/open-element/openelement/blob/e655a0bab6f1396f4ed1a10208794e51e592b0ce/docs/architecture/m08-closeout.md#row-cells-recorded).

**C+** is the production function frontend plus the generator admitting the
fixture with an empty diagnostic list: the shared harness
`testlib/m08-browser-harness.ts` throws on a non-empty frontend or generator
diagnostic list, and `generated-leaf.composition-ssr.test.ts` asserts both
lists empty directly. The M08 shapes therefore compile cleanly; `T+`/`T−` are
not claimed because no TypeScript type-check fixture exists for these two
cases, and `C−` is not claimed because their negatives are runtime.

| Case | C+ | S | K | U | D | F | Artifact | Head |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TSX-18 SSR seed/claim fidelity | pass | pass | pass | pass | pass | pass | `generated-leaf.phase-equivalence.browser.test.ts` (2), `generated-leaf.claim-negatives.browser.test.ts` (3), `generated-leaf.s2-ssr-claim.browser.test.ts` (13), `generated-leaf.authored-diagnostic.browser.test.ts` (7), `generated-leaf.m08-resource-parity.browser.test.ts` | `92a16e902`, `fcb8d4ae6`, `0e67e176b`, `116f4b5dffc2a4b8eb0aa730cb5208b7b142c59f` |
| TSX-30 repeated instances SSR/claim | pass | pass | pass | n/a | pass | R | `generated-leaf.composition-ssr.test.ts` (12), `generated-leaf.composition-ssr.browser.test.ts` (2) | `5ada043bf` |

**S (SSR).** `92a16e902`: the S2 Board's server bytes are asserted exactly —
`<section>`, one props text pair, the fixed `oe:when` branch, the `oe:each`
anchor with one `oe:k:s:*` per entry, the entry text pairs and the focus
carrier. The request probe is all-zero (owners, projections, regions, nodes,
range cleanups, subscriptions, unsubscribed, lineage, disposed), the three
request bindings are read once each, and `connect`/`onConnect`/`disconnect` are
never called. Six placements decode to the authored expressions through the
pinned `@jridgewell/trace-mapping@0.3.31`. `5ada043bf` adds the composition
producer: `Twice__ssr` returns
`<div class="twice"><span class="item">x</span><span class="item">x</span></div>`
from one local recipe render function called twice, a component-reference body
is shared by two sites with a per-read props record rebuilt per site, and a
children renderer is called once per projection site.

**K (Claim).** `92a16e902`: the Chromium-parsed bytes are claimed with 0
claim-period mutations, 1 owner, 1 projection, 1 region, 1 range cleanup and 5
subscriptions with the exact multiset
`[["count",2],["items",1],["open",1],["props",1]]`; focus and selection are
preserved, the section/ul/li/text/h1/branch node identities are the parsed
objects, and the classification is
`{structure: "equal", values: "equal", clean: true}`. A permitted difference
(`count=7` against `count=0` bytes) is `{structure: "equal", values:
"different", clean: false}` with the two `characterData` writes recorded at
`fcb8d4ae6`. Ten claim placements decode to the authored expressions.
`5ada043bf` records `projections=3 regions=3 owners=3 subs=2` for the
same-recipe claim and the same probe for the two-site children claim.

**U (Update).** `92a16e902`: the keyed reorder `a,c → c,a` produces only
`childList` records, 0 subscription/owner/projection deltas and the same two
`<li>` objects in swapped positions; the props replacement (`Board` →
`Board v2`) produces exactly one `characterData` record, 1 props read and keeps
the h1 text-node identity. Twelve update placements decode to the authored
expressions. TSX-30 records `n/a` for `U`: the contract's applicability matrix
gives the repeated-instance case no update phase.

**D (Dispose).** `92a16e902`: `dispose(false)` closes exactly the 5 live
subscriptions, increments `disposed` once and keeps the parsed DOM; a fresh
parse plus claim then `dispose(true)` removes the one owned `<section>`, leaves
the claim parent with 0 children and leaves a foreign sibling marker connected
with unchanged identity. A throwing cleanup runs LIFO
(`normal-after` > `throwing` > `normal-before`), surfaces the first error
unchanged, still closes all 5 subscriptions and still removes the region.
`5ada043bf` closes 2 and re-claims 2 (not 4) on the same-recipe shape.

**F (failure recovery).** `92a16e902` records the negatives: a stripped
condition anchor (`condition anchor at /0/1/anchor is not a comment`), a
foreign condition end (`condition end at /0/1/end does not match`), list-entry
template structure (`expected element 'li' at /0/0/each/entry/0`,
`expected element 'b' at /0/0/each/entry/0/0`, `extra node at /0/0/each/entry/0`)
and a nested static-directory seed (`static attribute class is out of order
(found data-kind) at /0/0`). Every case is `OEIR_LEAF_CLAIM_MISMATCH` with 0
mutations, 0 subscriptions, 0 unsubscriptions and unchanged borrowed DOM. A
removed `oe:k:` marker is recorded in the per-phase row as
`OEIR_LEAF_CLAIM_MISMATCH: list end at /0/2/0/each/end is not a comment` with
the same zero-resource result. `116f4b5dffc2a4b8eb0aa730cb5208b7b142c59f` adds the activation-throw
release, the throwing-cleanup multiset, the consumer-first rebuild and the
no-registry rebuild observation (the last one recorded as consumer obligation,
not accepted behavior).

**Diagnostics.** `0e67e176b`: a claim mismatch keeps its detail, DOM path,
`code` (`OEIR_LEAF_CLAIM_MISMATCH`), `phase` (`csr`), `severity` (`error`) and
`recoverable` (`false`), and appends exactly
` (authored <file>:<line>:<column>)`. The origin is a compile-time literal
emitted by `originArgs` / `claimError` / `claimErrorFrom` and formatted by
`locatedDetail`; it is not a source-map lookup and adds no structured field to
the error or its `toJSON()`. Seven tests assert the exact whole message for
text start, static-attribute count, static-attribute order, child order, list
end, list seed and condition branch; ten assert the formatter and every
helper's optional last argument. The directory range interior is excluded:
`OE_RUNTIME_STATIC_RANGE_MISMATCH` keeps its `file#Component` label.

**What this annex does not record.** No `T+`/`T−`/`C−` cell, no cross-engine
`B`, no packed consumer `P`, no TSX-30 `F`, no directory range-interior DOM
path, no entry-internal condition/list/composition, no `property` channel, no
request-scoped props/bindings lifecycle, no production wiring, no public ABI.

---
status: active
topic: Semantic evidence grid
summary: Per-case evidence ledger; a case is done only when its required cells carry a recorded result at a recorded SHA.
---

# Alpha16–18 semantic test matrix

Date: 2026-11-03. Status: **results are recorded in the per-milestone annex
pages — [M03–M07](./alpha16-18-matrix-m03-m07-annexes.md),
[M08](./alpha16-18-matrix-m08-annexes.md) and
[TSX](./alpha16-18-matrix-tsx-annexes.md); a grid cell carries a result only
where an annex names the artifact and the SHA**. Baseline:
`4f1f2001b24909086f7e7efe9e5016d48d615c91`. Latest recorded annex: the
**TSX-17 recorded results** annex in the
[TSX annex page](./alpha16-18-matrix-tsx-annexes.md) (the M14
full-await server async boundary: all six required cells `T+`, `T−`, `C+`,
`C−`, `S`, `F` recorded — the type cells from the new
`packages/compiler/__tests__/server-component-full-await.typecheck.test.ts`,
the compile/SSR/failure cells for the D1 and R7 channels and the nine located
`OEC9032` boundaries, with no D2-as-authored fixture), recorded at
`1b23f677e7e315a479aad385033ff6b60dfc5926` plus the `T+`/`T−` fixture commit.
Before it, the **M08
recorded results** annex records the stateful list
across S → K → U → D, the composition shapes, the claim negatives and the
authored-location diagnostics, recorded by
[the M08 closeout record](https://github.com/open-element/openelement/blob/e655a0bab6f1396f4ed1a10208794e51e592b0ce/docs/architecture/m08-closeout.md) at `116f4b5dffc2a4b8eb0aa730cb5208b7b142c59f`. The M07
annexes in the [M03–M07 annex page](./alpha16-18-matrix-m03-m07-annexes.md) are
unchanged history: M07-1 is signed off on
`ac8c218614e2d4749435c51edf3eaf15eb65f6fd` (Node DOM shim, 非浏览器资格), M07-2
on `70eb2381cab2ef238903cb583f3925976206e901` (browser qualification, chromium
147.0.7727.15, LOCAL), M07-4 on
`c4bff6dfc7efbdf2d5ad65442b82f1ccd4b3bb20`, and M07-5 on
`b82e63bdfa1794897e9ddf1ef32c262f48368883` (owner decision 2026-11-12, progress
ledger §4.4). The M08-1b, M08 text-boundary, M08 condition, M08 list and M08
input/void annexes are LOCAL slice records: each states what it does not
record, and none of them fills a grid cell by itself. The
[M08 annex page](./alpha16-18-matrix-m08-annexes.md) is the one record that fills
TSX-18 and TSX-30, for the cells it names; every
other cell of those two rows stays `R`, including `T+`/`T−`/`C−`, the
cross-engine `B` (M13) and the packed `P` (M12). Leaf-range protocol notes
under TSX-18 / TSX-30 that are not browser evidence stay 非浏览器资格 (Node DOM
shim, LOCAL) comments only.

The **permitted seed state** used by the M08 evidence is defined once in
[the M08 list wire record](./m08-list-wire.md) §4.1; the annex pages reference
it rather than restating it. It classifies equal slots as clean, unequal
text/attribute/boolean values as permitted activation compare-writes recorded
as non-clean, and structural/key/static-seed mismatches as fail closed. It adds
no strict/default-refusal mode and no wire seed. A row that says "no permitted
seed-state compare" means no reject/strict compare was proved; it does not mean
the activation compare-write is absent.

Revision 2026-11-05: acceptance area 17 is redefined as **Class authoring
migration coverage** — M10 partition evidence for the public API and browser
runtime. The earlier "class compatibility on the shared backend" reading is
SUPERSEDED HISTORY — it conflicted with approved P-5 (no authoring compatibility
adapter), and it assigned migration work to M09, whose definition is the generated
Native Custom Element boundary, not a class adapter. Class→function migration is
M10 evidence; M09 owns only the generated CE boundary.

One row per case in [the TSX contract](./tsx-author-candidate-contract.md). This
matrix is the evidence ledger: a case is "done" only when its required cells
carry a recorded result at a recorded SHA. An empty cell is unfinished work, not
a pass.

## Legend

| Column | Meaning |
| --- | --- |
| **T+** | type-checks with the authored types |
| **T−** | a type error is reported for the stated misuse |
| **C+** | compiles successfully |
| **C−** | a source-located compile diagnostic is produced |
| **M** | fresh Mount in a browser |
| **U** | Update |
| **S** | SSR |
| **K** | Claim on existing SSR DOM |
| **D** | Dispose / cleanup accounting |
| **F** | failure recovery (error, mismatch, throwing cleanup) |
| **B** | cross-engine (Chromium / Firefox / WebKit) |
| **P** | independent packed consumer |

Symbols: `R` required, `o` optional-but-recorded, `n/a` inapplicable (the reason
is in the contract's matrix), `—` not yet defined and therefore an OPEN blocker,
`not claimed` no backing artifact exists at any recorded SHA (the row's annex
states why; it is not a pass and not a silently unrecorded `R`).

Cross-engine is required for every case that touches DOM, and is marked `R` for
the slices that the release gates on (TSX-04, 06, 07, 09, 10, 14, 18, 23, 30).

## Matrix

| Case | T+ | T− | C+ | C− | M | U | S | K | D | F | B | P |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| TSX-01 roots/fragments/empty | R | R | R | R | R | n/a | R | R | R | R | R | o |
| TSX-02 signal/computed | R | R | R | R | R | R | R | R | R | R | R | o |
| TSX-03 props/destructuring | R | R | R | R | R | R | R | R | n/a | R | R | o |
| TSX-04 keyed props replacement | R | R | R | R | R | R | n/a | R | R | R | R | R |
| TSX-05 local vs computed vs inline | R | R | R | R | R | R | R | R | n/a | R | R | o |
| TSX-06 conditions/zero | R | R | R | R | R | R | R | R | R | R | R | o |
| TSX-07 keyed movement | R | R | R | R | R | R | n/a | R | R | R | R | R |
| TSX-08 unkeyed positions | R | R | R | R | R | R | R | R | R | R | R | o |
| TSX-09 reusable JSX values | R | R | R | R | R | R | R | R | R | R | R | R |
| TSX-10 repeatable children | R | R | R | R | R | R | R | R | R | R | R | R |
| TSX-11 spread order/removal | R | R | R | R | R | R | R | R | n/a | R | R | o |
| TSX-12 events/callbacks/refs | R | R | R | R | R | R | n/a | R | R | R | R | o |
| TSX-13 context isolation | R | R | R | R | R | R | R | R | R | R | R | o |
| TSX-14 CE connection lifetime | not claimed — no type-check fixture exists | not claimed — no type-check fixture exists | pass | pass | pass | pass | n/a | pass | pass | pass | pass | not claimed — M12 packed proof covers one island, not this row |
| TSX-15 runtime renderability | R | R | R | R | R | R | R | R | n/a | R | R | o |
| TSX-16 iterables | R | R | R | R | R | R | R | R | n/a | R | R | o |
| TSX-17 server async boundary | pass | pass | pass | pass | n/a | n/a | pass | n/a | n/a | pass | o | o |
| TSX-18 SSR seed/claim fidelity | R | R | pass | R | n/a | pass | pass | pass | pass | pass | R | o |
| TSX-19 error/cleanup containment | R | R | R | R | R | R | R | R | R | R | R | o |
| TSX-20 native CE / third-party WC | not claimed — no type-check fixture exists | not claimed — no type-check fixture exists | pass | pass | pass | pass | n/a | pass | pass | pass | pass | pass |
| TSX-21 precompiled package | R | R | R | R | R | R | R | R | R | R | o | R |
| TSX-22 HMR/source locations | R | R | R | R | R | R | R | n/a | n/a | R | o | n/a |
| TSX-23 one recipe inserted twice | R | R | R | R | R | R | R | R | R | R | R | R |
| TSX-24 shared external signal | R | R | R | R | R | R | R | R | R | R | R | o |
| TSX-25 deferred insertion | R | R | R | R | R | R | n/a | n/a | R | R | R | o |
| TSX-26 projection deletion/cross-owner | R | R | R | R | R | R | n/a | n/a | R | R | R | o |
| TSX-27 parent owner disposal | R | R | R | R | R | n/a | n/a | R | R | R | R | o |
| TSX-28 evaluation counts | R | R | R | R | R | R | R | R | n/a | R | R | o |
| TSX-29 dynamic component type | R | R | R | R | n/a | n/a | n/a | n/a | n/a | R | n/a | n/a |
| TSX-30 repeated instances SSR/claim | R | R | pass | R | n/a | n/a | pass | pass | pass | R | R | R |

`n/a` reasons live in the contract's applicability matrix and must not be
invented per row.

`pass` appears only where a named annex names the artifact and the SHA; a cell
that annex does not name stays `R` (or `not claimed`, where the annex says no
backing artifact exists at all), even when the same phase is recorded
elsewhere for another case. TSX-18/TSX-30 `pass` cells are the [M08 annex
page](./alpha16-18-matrix-m08-annexes.md)'s;
the TSX-17 cells are the M14 annex's. `B` is M13 and `P` is M12 in every
Alpha16a row.

**Claim acceptance chain.** Rows TSX-18 and TSX-30 are one chain, not separate
checkboxes: marker/order encoding, key alignment, permitted seed state, bounded
mismatch recovery and duplicate-subscription accounting. M07 owns the leaf proof;
M08 owns the stateful SSR→claim proof. The M07a slice (authored-order structural
adoption of a static leaf, mismatch before subscribe, one subscription set per
successful claim) does not fill TSX-18 or TSX-30. A validation failure writes
nothing. An activation failure may leave an earlier dynamic write while
resources are released with `dispose(false)`. That is not a whole-claim byte
rollback, and it does not change the successful-claim input/focus obligation.
M07b static sibling ranges are DOM contract fixtures for one private directory.
They are not SSR success evidence and do not fill TSX-18 or TSX-30 either.
Zero subscriptions on a static range are not a dynamic-subscription account.

The M07b generator extension (PR #1749) adds no TSX-18/TSX-30 cell: its
mount/claim directory DOM shape is proved against a Node DOM shim, not a
browser. M07-5 (in progress, not signed off) suppresses `oe:r:` / `oe:/r:`
markers on a pure-mount tree (ADR-0175 D-2). A tree that emits a claim function
still mounts them. That suppression is not SSR→claim and does not fill
TSX-18 or TSX-30.

The [M07-1 annex](./alpha16-18-matrix-m03-m07-annexes.md) records leaf-scope **K** notes for TSX-09, TSX-10,
TSX-23 and a partial TSX-01 shape. Those notes do not fill the grid, do not
fill TSX-18 or TSX-30, and are not SSR→claim. Qualification is 非浏览器
(Node DOM shim). M07-1 is signed off on
`ac8c218614e2d4749435c51edf3eaf15eb65f6fd`; that sign-off is the Node DOM shim
result and does not fill the grid. The [M07-2 annex](./alpha16-18-matrix-m03-m07-annexes.md) records leaf-scope
chromium evidence and is signed off on
`70eb2381cab2ef238903cb583f3925976206e901`. The M07-4 note records that
bounded mismatch recovery is signed off on
`c4bff6dfc7efbdf2d5ad65442b82f1ccd4b3bb20`. The M07-5 note records the signed-off leaf-range protocol
(`b82e63bdfa1794897e9ddf1ef32c262f48368883`; progress ledger §4.4). None of these fills
TSX-18 or TSX-30, and none of them is SSR→claim.

**Chain complete at M08 (2026-11-13).** M07 proved the leaf half and that
history is unchanged. M08 supplies the stateful half on the same list:
marker/order encoding and key alignment (`df17534db`, `431f1df59`,
`61efa69cb`); the permitted seed state defined once in
[the M08 list wire record](./m08-list-wire.md) §4.1 and classified in the S2
vertical at `fcb8d4ae6` (equal → clean, a value difference → non-clean, a
structural mismatch → fail closed); bounded mismatch recovery and the
fail-closed negative set at `92a16e902`, with the directory rollback at
`c4bff6dfc`; duplicate-subscription accounting (the exact multiset and the
reclaim count at `92a16e902`, the two-region account at `116f4b5dffc2a4b8eb0aa730cb5208b7b142c59f`); and
the authored mismatch location at `0e67e176b`. TSX-18 and TSX-30 carry those
cells; the [M08 annex page](./alpha16-18-matrix-m08-annexes.md) is the per-cell
record. Cross-engine `B` and packed
`P` are not part of this chain at Alpha16a (M13/M12).

**TSX-04 row status (recorded 2026-11-09).** M06b2b's same-key keyed content
replacement is TSX-04-adjacent supporting evidence only; the TSX-04 `M`/`U`/`D`
cells stay open, and the row is not counted toward the already-recorded M06 exit
(M06's exit rests on its own rows and the S2 evidence). Filling the row and
assigning its per-phase cells is M08-era evidence work.

## Acceptance coverage (taskbook §18)

The 21 required acceptance areas map to matrix rows and milestones. A row with
no backing matrix row is a defect in this document, not a gap in the product.

| # | Acceptance area | Matrix rows | Milestone |
| --- | --- | --- | --- |
| 1 | Function Components | TSX-01, 02, 23 | M03 |
| 2 | Nested hostless composition | TSX-01, 09, 10 | M04, M06 |
| 3 | Fragments and multi-root | TSX-01 | M02 |
| 4 | Empty output | TSX-01 | M02 |
| 5 | Props and Children | TSX-03, 04, 10 | M04, M06 |
| 6 | Reusable JSX values | TSX-09, 23, 25 | M04 |
| 7 | Signals | TSX-02, 05 | M04 |
| 8 | Fine-grained updates | TSX-02, 05, 28 | M05 |
| 9 | Keyed identity | TSX-07, 08 | M06 |
| 10 | Props replacement | TSX-04, 24 | M06 |
| 11 | Event behaviour | TSX-12, 20 | M05 |
| 12 | Cleanup and disposal | TSX-19, 26, 27 | M04 |
| 13 | SSR | TSX-17, 18, 30 | M08 |
| 14 | DSD | TSX-18, 30 | M08 |
| 15 | Claim / hydration | TSX-18, 30 | M07, M08 |
| 16 | Security | cross-cutting negatives §4 (all rows) | M05, M13 |
| 17 | Class authoring migration coverage | migration equivalence for the 2026-11-03 baseline set of 219 in-tree files recorded as matching `@element(` (historical size metric, not a current count), plus the generated CE platform boundary (TSX-14/20 cover the CE slice; no dedicated TSX row) | M10 (migration); M09 (CE boundary) |
| 18 | Router compatibility | Framework Mode regression (not a TSX row) | M11 |
| 19 | Packed consumer compatibility | TSX-21 | M10a (non-gating smoke), M12 (final) |
| 20 | Browser and server qualification | cross-engine column plus server matrix; qualifies the M06/M08 dual-backend comparison | M13 |
| 21 | No unintended dependency on the old generic executor | graph + reachability evidence | M10 |

Two acceptance areas deliberately have no dedicated TSX row: class authoring
migration and Router compatibility are cross-cutting regressions, not
author-language cases. They still need evidence: class migration is owned by M10
and the generated CE slice by M09; Router is owned by M11.

Area 17 is **Class authoring migration coverage**, and its status must not be
misread:

- **CURRENT FACT**: at the 2026-11-03 baseline, 219 in-tree files matched
  `@element(` in that round's scan. That is a **historical size metric**, not a
  current precise count; execution re-inventories the actual set at its own SHA.
  This document previously described area 17 as "class fixtures on the shared
  backend".
- **SUPERSEDED HISTORY**: that shared-backend reading is replaced. It assumed a
  class frontend is retained and made to share a backend with function
  components — an adapter. Approved P-5 builds no authoring compatibility
  adapter, and the Class authoring API retires in Alpha16b.
- **APPROVED TARGET** ([execution plan](./alpha16-18-execution-plan.md), M09 and
  M10): M09 is the generated Native Custom Element boundary — emitted element
  class, registration, property/attribute conversion, events, Shadow DOM/DSD
  interop, third-party WC compatibility. Only explicit Native Export / Island
  Boundary sites generate a CE; hostless function components are never forced into
  elements. M10 owns the separate class-authoring migration evidence under its
  public-API and browser-runtime partitions; it is not an adapter either.

So area 17 is **migration-and-retirement evidence**: behavioural equivalence after
that baseline file set is migrated to function components (M10; the inventory is
re-taken at execution), plus the generated CE platform boundary (M09). It is
*not* evidence that a class frontend is preserved and shares a backend with
function components. The per-file class→function migration matrix and capability
inventory named as evidence in
the retirement roadmap (retired into Git history on 2026-11-10)
are the record for the migration half; matrix rows TSX-14 and TSX-20 cover the
CE-boundary slice.

## Evidence format

Each recorded result needs, at minimum:

```text
case:      TSX-23
phase:     Claim
result:    pass | fail | not-run
sha:       <commit the evidence was produced from>
artifact:  <test name, browser, command, or packed-consumer log>
notes:     instance count, owner count, cleanup count where relevant
```

A result without a SHA is not evidence. A result copied from a previous release
is not evidence for this one.

## Assertions that a screenshot or text diff must never replace

1. Instance and owner counts (two insertions ⇒ two owners).
2. Cleanup counts (zero surviving resources after dispose).
3. DOM node identity across keyed reuse.
4. Input value, focus and selection preservation across claim and reuse.
5. Handler reads the current item after keyed replacement.
6. Duplicate-subscription counts after claim.
7. Source-located diagnostics for every negative case.
8. Absence of server-only modules from the client graph.
9. Byte attribution for generated code plus helpers, measured on the full
   reachable closure.
10. Packed-consumer install with no workspace alias and no library TSX.

Alpha16a claims only M01-M08 evidence with G1/G2 recorded. Rows depending on
M09-M13 (generated CE boundary, class authoring migration under M10, Router
integration, packed qualification, full browser/server qualification, executor
unreachability) belong to Alpha16b and must not be reported as Alpha16a results.

# ADR-0189: File-size ceiling and the grandfathering ledger

- Status: **ACCEPTED** (2026-12-01; Alpha18 size-discipline lane). This record is the governance carrier of the file-size ceilings, the committed grandfather ledger and the checker that enforces both; it decides a repository-wide hygiene rule, not a product behavior.
- Date: 2026-12-01
- Owner authorization: Alpha18 owner directive (2026-12-01) — "no giant files may be introduced and existing giant handwritten files must be split; architecture must reach a reasonable state". The lane scope (policy + checker + first split phase, with the policy and checker committed separately from the split) was fixed by that directive. This record creates no release, tag, publication or milestone claim.
- Amends: nothing. The design principles (P1–P8) are unchanged; this is a repo-internal hygiene constraint that operates alongside them.
- Number: 0189.
- Related: [File-size policy](../architecture/file-size-policy.md) (the governing prose and the split protocol); [Design principles](../architecture/design-principles.md) (P7 four-question review, P8 seam ownership, output discipline); [ADR-0163](./ADR-0163-seam-single-ownership.md) (the precedent for mechanical registries with one reader); [ADR-0160](./ADR-0160-architecture-debt-repayment.md) (the debt-repayment charter this lane's splits extend).

## Context

**1. The tree carries a large pre-existing inventory.** At the pre-rebase lane
base `7ce12d058`, 95 handwritten **code** files were at or above a uniform
800-line inspection line in a code-only census (generated artifacts excluded;
documentation pages were not measured by that census). The adoption snapshot was
re-anchored onto the integration tip the lane lands on — first to `c8c28d6c8`
(R12 amendment) and then to `fb9f4a7b6` (R14 amendment) — see D-4 and the
amendments. The inventory is led by
`tests/fixtures/web-component-interop/qualify.ts` (2455 lines),
`packages/compiler/src/internal/compiler/semantic-ir/generated-leaf/claim-emission.ts`
(2339), `generated-element/site.ts` (2266) and
`tests/fixtures/abi-package/run-consumer.ts` (2182). The inventory is a fact
about accumulated module scope, not a claim that any single file is wrong.

**2. No file-size rule existed.** Nothing in the repository bounded a
module's size, so a new 3000-line file was as reviewable as a 300-line one and
nothing forced the existing large files to shrink. Prose guidelines would not
survive contact with a pre-existing inventory this large: the only durable form
is a machine-checked ceiling plus a recorded starting point.

**3. A hard ceiling with no adoption record would fail on day one.** Any policy
whose ceilings (600 source / 1000 tests / 500 docs) applied retroactively to the
adoption tree would flag the whole inventory. The policy therefore ships with a
committed ledger of the files that were already above their ceiling at adoption,
each with the size it may not grow past. Without that ledger the checker could
only be advisory, which is the state this record replaces.

**4. The lead inventory is measured at 800 lines and the ceilings are lower.**
The 95-file inventory is the lane baseline, but a 600-line source ceiling also
covers files in the 600–799 source band that the 800-line code census did not
record, and the 500-line docs ceiling covers every docs page above it — including
three pages at/above the 800-line line that the code-only census never measured.
Starting from a 95-entry snapshot alone would make those pre-existing files "new
violations" and the gate could not pass; the ledger therefore records both
provenance groups (`inventory` and `adoptionBand`) explicitly rather than
silently widening the snapshot.

**5. Discovery must not become a second source of truth.** A hand-maintained
file list would drift immediately (P6). The tree is enumerated through
`git ls-files --cached --others --exclude-standard`, so the scan sees tracked
files and untracked non-ignored files, while build output and git-ignored
generated artifacts never enter the scan. Only artifacts that could be
force-tracked are exempted, and each such exemption is a declared path prefix
with a reason in the baseline.

## Decision

**D-1. Three categories, three ceilings.** Handwritten source under
`packages/<pkg>/src`, `apps/`, `tools/` and `www/tools/` is capped at 600
lines; tests (any `*.test.*`/`*.spec.*` file, files under `__tests__/`, and the
`tests/` tree) at 1000; documentation pages (`docs/` `*.md`) at 500. The
category order is part of the contract (a test under `tools/` gets the test
ceiling). Paths outside the covered roots are not scanned and are not governed
by this record.

**D-2. One governing document, one enforcing checker.** The policy lives in
`docs/architecture/file-size-policy.md` and is the only prose authority; the
baseline names it, and the checker refuses a baseline whose `policy` field
does not resolve to that path. `tools/repo/check-file-size.ts` is the single
enforcer: pure evaluation functions plus a thin CLI, wired into the root
`check` chain (the PR CI path is `vp run check`) and the release gate's
`boundaries` phase, which already runs the cheap repository checks; the source
gate is not touched, so no CI-step evidence registration is duplicated for a
repository-hygiene rule that the fast check chain already runs. Failure output
names the kind, path, line count and the governing ceiling or ledger group.

**D-3. The ledger is a ratchet.** `tools/repo/file-size-baseline.json` records
the adoption snapshot. A new over-ceiling file fails; a recorded file may not
grow past its recorded `lines`; a missing recorded file fails; a split lowers or
deletes its entry in the same commit and the ledger may only shrink. The
checker reports reclaimable entries (files now at or below their ceiling) and
recorded headroom so the ledger cannot retain silent slack. Adding an entry for
a file above the ceiling is a policy violation, not a fix.

**D-4. Adoption provenance is explicit; the group definitions are
machine-checked, the measurement is recorded.** The baseline carries the
adoption commit, the inventory line, the clean-checkout scan count
(`scannedFiles`), and two groups with reasons: the code-only 95-file lead
inventory at the 800-line inspection line, and the adoption band of files
already above their category ceiling at adoption but outside that census — below
the inventory line, or documentation pages the code census never measured (so
the band is not "below 800": three docs pages are above it). The checker
validates the schema, the policy path, the commit shape, duplicate/overlapping
entries, entry categories, that every recorded file still exists in the scan,
that every `inventory` entry is at or above the inventory line and is not a
documentation page, and that every `adoptionBand` entry is strictly above its
category ceiling. The adoption commit and scan count are recorded provenance,
not live invariants: the count is the classified-file census of a clean
checkout of `adoptionCommit` (`git ls-files --cached --others
--exclude-standard` through the policy's path classifier, minus the declared
generated prefixes — the checker itself post-dates the adoption commit, so it
cannot literally be run there), and the live tree is never compared to it
because the tree grows.

**D-5. Generated artifacts are exempt by declaration only.** The baseline's
`generated` entries are repository-relative path prefixes, each with a reason;
no filename pattern is magic. Because discovery is git-based, git-ignored build
artifacts are out of scope by construction and the declarations exist for the
artifacts that could be force-tracked.

**D-6. Report mode is an artifact, not stdout.** `--report <path>` writes the
largest files, ledger headroom, reclaimable entries and generated exemptions to
a file; the checker's stdout remains the one summary line required by the
constitution's output discipline.

## Consequences

- A file-size regression is now a red gate on the same tree as formatting,
  lint and typecheck; the 129-entry adoption ledger (95 inventory + 34 adoption
  band) is the recorded starting debt, and it may only shrink.
- Splitting is the only way new large modules enter the tree, and the split
  protocol keeps behaviour preservation ahead of line count.
- The ledger is intentionally a committed snapshot rather than a derived view:
  git knows history, not the adoption policy, and the ledger is the register
  the ratchet is measured against. It is a config artifact, excluded from the
  ceilings.
- Changing a ceiling, the covered roots or the ledger protocol is a policy
  change governed by this record; an amendment updates the ADR and the policy
  document together.

## What this record does not prove

- It claims no architectural quality: a file under the ceiling can be poorly
  factored and a file over it can be cohesive. The ceilings bound module scope,
  not design.
- It does not prove the first split phase's behaviour preservation; each split
  carries its own tests, and the lane's split commit is reviewed separately
  from this policy commit.
- It covers only the declared roots; `www/app`, `benchmarks/` and other
  uncovered trees are outside the rule until a later amendment widens them.
- Generated-artifact exemption does not prove the exempted artifacts are
  current; their own generators and `--check` tasks own that.

## Amendment — 2026-12-01 (R12 independent verification)

**Re-anchored adoption snapshot.** The policy commit was authored from lane
base `7ce12d058`; the lane was then rebased onto the integration tip
`c8c28d6c8`, where six recorded files had already grown past their recorded
adoption sizes (`claim-emission.ts` 2339→2340, `generated-element/shell.ts`
2034→2078, `island-scanner.ts` 1951→2075, `server-emission.ts` 1841→1842,
`mount-emission.ts` 1715→1716, `public-runtime.ts` 722→733 — the last from the
adoption band). The snapshot is re-anchored to `c8c28d6c8` and every entry is
re-measured on a clean checkout of that commit: 127 ledger entries after the
first split phase, from an adoption ledger of 129 (95 inventory + 34 adoption
band) with 110 files above their category ceilings. This is a provenance
correction, not a relaxation: each recorded ceiling equals its file's size at
the recorded adoption commit, the recorded path set is still the lead's census,
and the ratchet is unchanged from the re-anchored snapshot — entries may only
shrink.

**Two corrected provenance defects.** The band was documented as "below the
800-line inspection line", but the inventory was a code-only census that never
measured documentation pages: three docs pages at/above 800 lines (1434, 1210,
1067) are legitimately in the band, which is "above the category ceiling at
adoption and outside the inventory snapshot". The original draft also recorded
1429 scanned files; the classified-file census of a clean checkout is 1425 at
`7ce12d058` and 1427 at `c8c28d6c8` (the 1429 figure was a worktree measurement
that included three transient untracked-but-non-ignored files; an earlier 1426
figure was a replay count that came from copying the checker modules into the
clean tree, not the census). The baseline
now records `scannedFiles`, and the policy document and the checker enforce the
group definitions structurally, so the provenance that used to be prose is
machine-checked; the commit and count are documented as recorded provenance
reproducible at `adoptionCommit`.

**Known limits accepted with this amendment** (documented rather than
enforced): the ledger's 19 reclaimable entries at adoption are inventory test
files already below the 1000-line test ceiling (report-only); generated-artifact
exemptions are declarations for force-tracked artifacts that the current scan
surface does not yet reach; a tracked-but-vanished file fails closed as a raw
read error rather than a named violation; and "delete the entry in the same
commit" is review-enforced through `--report`, not mechanically enforced.

## Amendment — 2026-12-01 (R14 landing: re-anchored to the integration tip)

**Re-anchored to `fb9f4a7b6`.** The lane was rebased onto the current integration
tip `fb9f4a7b6` (the I6 component-packages base plus #1827, the fixtures
reducibility S0/S1/S2 phase and the Windows ABI-fixture fixes) and the adoption
snapshot is re-anchored to it. The classified-file census of a clean checkout of
that commit is **1430** files (525 source / 825 test / 80 docs) — the new
`scannedFiles`. Five recorded entries had drifted with the integration history
and are re-measured on that clean checkout:
`tests/fixtures/abi-package/run-consumer.ts` 2182→**2205** and
`packages/router/src/vite/internal/ssg/entry-descriptor.ts` 937→**980**
(integration growth that predates this lane), and
`tests/fixtures/router-request-time/e2e/kr2-diagnostic.spec.ts` 1649→**1210**,
`tests/fixtures/abi-package/run-stock-consumer.ts` 1119→**1098**,
`tests/fixtures/router-request-time/e2e/live.spec.ts` 1056→**913** (the
fixtures-reducibility trims). Each is recorded at its measured size at
`fb9f4a7b6`; no other entry changed.

**The re-anchor is the documented provenance exception, not a relaxation.** The
ledger lands on an integration history whose files it never measured, so the
snapshot is re-anchored to the tip it lands on: every recorded ceiling is again
*exactly* its file's size at the recorded `adoptionCommit`, the recorded path
set is still the lead's census (93 inventory + 34 adoption band), and the ledger
still may only shrink from here. No file this lane touched had its ceiling
raised — the two increases are upstream drift in files the lane never edited,
recorded at their pre-existing measured size, and `live.spec.ts` is now at/below
the 1000-line test ceiling so its entry joins the 19 already-reclaimable
inventory test entries as report-only (20 total). The adoption band is unchanged
(34 entries, all still above their category ceilings). The two files this lane
splits are still giants at `fb9f4a7b6` (`mount-emission.ts` 1716,
`island-scanner.ts` 2075 — 2 of the 109 files above a category ceiling there);
their entries stay absent because the split commits precede this re-anchor, and
on the lane tree they are 347 and 424 lines, under the 600-line source ceiling.

**Census convention corrected (R14 LOW).** D-4 and the policy document now state
the measurement as the classified-file census of a clean checkout, not "run the
checker at the adoption commit" (the checker does not exist there): **1425** at
`7ce12d058`, **1427** at `c8c28d6c8`, **1430** at `fb9f4a7b6`.

## Amendment — 2026-12-01 (append-only ADR records ratcheted)

The Alpha18 architecture pass brought every mutable source, test and
documentation file under its category ceiling, but three ADR records
(`ADR-0160` 1067, `ADR-0164` 695, `ADR-0182` 1434) cannot be split: ADRs are
append-only, and relocating their text would rewrite the record. The baseline
therefore gains a third, narrow provenance group, `historicalRecords`: records
that stay above the docs ceiling, carry a governance reason, and are ratcheted
at their measured size (no growth). This is not a ceiling relaxation for
mutable pages — the parser rejects non-documentation paths, and every ADR that
is amended must stay within its recorded size or archive the added material on
a new page. The policy document states the rule; the checker enforces it.

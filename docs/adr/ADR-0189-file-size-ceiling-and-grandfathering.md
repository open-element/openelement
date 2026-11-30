# ADR-0189: File-size ceiling and the grandfathering ledger

- Status: **ACCEPTED** (2026-12-01; Alpha18 size-discipline lane). This record is the governance carrier of the file-size ceilings, the committed grandfather ledger and the checker that enforces both; it decides a repository-wide hygiene rule, not a product behavior.
- Date: 2026-12-01
- Owner authorization: Alpha18 owner directive (2026-12-01) — "no giant files may be introduced and existing giant handwritten files must be split; architecture must reach a reasonable state". The lane scope (policy + checker + first split phase, with the policy and checker committed separately from the split) was fixed by that directive. This record creates no release, tag, publication or milestone claim.
- Amends: nothing. The design principles (P1–P8) are unchanged; this is a repo-internal hygiene constraint that operates alongside them.
- Number: 0189.
- Related: [File-size policy](../architecture/file-size-policy.md) (the governing prose and the split protocol); [Design principles](../architecture/design-principles.md) (P7 four-question review, P8 seam ownership, output discipline); [ADR-0163](./ADR-0163-seam-single-ownership.md) (the precedent for mechanical registries with one reader); [ADR-0160](./ADR-0160-architecture-debt-repayment.md) (the debt-repayment charter this lane's splits extend).

## Context

**1. The tree carries a large pre-existing inventory.** At integration HEAD
`7ce12d058`, 95 handwritten files were at or above a uniform 800-line
inspection line (generated artifacts excluded), led by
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
covers files in the 600–799 band that the 800-line census did not record (and
docs pages above 500 lines). Starting from a 95-entry snapshot alone would make
those pre-existing files "new violations" and the gate could not pass; the
ledger therefore records both provenance groups (`inventory` and
`adoptionBand`) explicitly rather than silently widening the snapshot.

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

**D-4. Adoption provenance is explicit and machine-checkable.** The baseline
carries two groups with reasons — the 95-file lead inventory at the 800-line
inspection line, and the adoption band of files already above their category
ceilings but below that line — plus the adoption commit and inspection line.
The checker validates the schema, the policy path, the commit shape, duplicate
entries, entries outside the scanned categories, and that every recorded file
still exists in the scan.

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

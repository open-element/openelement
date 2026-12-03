---
status: active
topic: File-size ceiling and grandfather ledger
summary: The per-category line ceiling for handwritten source, tests and docs, the committed grandfather ledger, the split protocol and the checker that enforces all three.
---

# File-size policy

This document is the governing policy for [ADR-0189](../adr/ADR-0189-file-size-ceiling-and-grandfathering.md).
A file ceiling is not a code-quality metric and not an instruction to compress
code: it bounds how much unrelated responsibility a single module can hide, and
it keeps review diffs, import graphs and ownership legible. The ceiling is
enforced mechanically by `tools/repo/check-file-size.ts`; the grandfather ledger
is `tools/repo/file-size-baseline.json`.

The unit is the physical line count (a trailing newline does not add a line).
The checker computes it from bytes on disk; the `--report` mode prints the same
count it enforces.

## Ceilings

| Category | Covered paths | Ceiling |
| --- | --- | --- |
| Handwritten source | `packages/<pkg>/src/`, `apps/`, `tools/`, `www/tools/` — `.ts`/`.tsx`/`.mts`/`.cts`/`.js`/`.jsx`/`.mjs`/`.cjs` | 600 lines |
| Tests | any `*.test.*` / `*.spec.*` file, any file under a `__tests__/` directory, and the `tests/` tree | 1000 lines |
| Documentation | `docs/` pages (`*.md`) | 500 lines |

The category order is deliberate: a test under `tools/` gets the test ceiling,
not the source one, and a documentation page is never counted as code. Paths
outside the covered roots (for example the `www/app` site application,
`benchmarks/`, or package files outside `src/`) are **not** scanned; the policy
claims nothing about them until a later amendment widens the surface. A test
suite should be split by describe area rather than by line count, and a test
helpers module belongs in a named `testlib`-style file, not in a test file.

Generated artifacts are exempt only when **declared** in the baseline's
`generated` list with a reason, and each entry is a repository-relative path
prefix. There is no name-pattern exemption: `*_generated-*` is not magic, the
declaration is. Build output and git-ignored artifacts never enter the scan at
all, because discovery enumerates the tree through
`git ls-files --cached --others --exclude-standard`.

### Append-only historical records

ADR decision records are governed by an amend-only rule: a later decision may
append an amendment, but the record's history is never rewritten or relocated
wholesale. Splitting such a page to satisfy the docs ceiling would break that
rule, so the baseline carries a third, deliberately narrow group:

- `historicalRecords` — append-only ADR records above the 500-line docs
  ceiling at adoption. Each is recorded with its size and a governance reason,
  and it is ratcheted exactly like a grandfather entry: the record may not
  grow past its recorded size, and any amendment that pushes it past that size
  fails the check (amend in place concisely, or archive the new material as a
  new linked page — never extend the record). The group cannot be used for
  mutable pages: the parser rejects a `historicalRecords` entry that is not a
  documentation page, and it is checked against the other groups for duplicate
  paths.

This exemption is about governance, not about size: the three records are
listed in the report and remain visible. If an ADR is later superseded, the
superseding record replaces it and the old page leaves the ratchet.

## The grandfather ledger

`tools/repo/file-size-baseline.json` is the committed adoption snapshot. It
records every file that was already above its category ceiling at adoption and
the recorded ceiling it may not grow past. It records the adoption commit and
the clean-checkout scan count, and it has two provenance groups:

- `inventory` — the Alpha18 lead's 95-file handwritten **code** inventory,
  measured by a code-only census at the uniform 800-line inspection line (the
  lane's measuring line) over the tree at the adoption commit. Documentation
  pages were never in that census;
- `adoptionBand` — the files that were already above their category ceiling at
  adoption but outside the inventory snapshot: below its 800-line line, or
  documentation pages the code census did not measure. For the 500-line docs
  ceiling that includes pages above 800 lines (three do at adoption), so the
  band is **not** "everything below 800". A 600/1000/500 policy cannot start
  from an 800-line code inventory without grandfathering them.

The two group definitions are structural claims, not free-form notes: the
checker enforces them (`inventory` entries at or above the inventory line and
code-only; `adoptionBand` entries strictly above their category ceiling). The
adoption commit and `scannedFiles` are recorded provenance, not live
invariants — the count is the **classified-file census of a clean checkout** of
`adoptionCommit` (`git ls-files --cached --others --exclude-standard` through
this policy's classifier, minus the declared generated prefixes; the checker
post-dates the adoption commit, so it cannot literally be run there), and the
current tree is never compared against the count (the tree grows as files are
added). The snapshot has been re-anchored twice onto the integration tip the
lane lands on (ADR-0189 amendments: `c8c28d6c8`, then `fb9f4a7b6`); a re-anchor
re-measures every entry on a clean checkout of the new tip and is the only
documented exception to the shrink-only rule below.

The ledger is a ratchet, not an allowlist. The rules are:

1. **A new over-ceiling file fails.** New files start under the category
   ceiling and never enter the ledger. The only way to add a large module is to
   split it; editing the ledger to admit it is a policy violation, not a fix.
2. **A recorded file may not grow past its recorded ceiling.** The entry is a
   ceiling, never a licence. The recorded ceiling is the file's adoption size
   until a split lowers it.
3. **A split lowers or removes its entry in the same commit.** When a file
   shrinks but stays above its category ceiling, lower its recorded `lines` to
   the new size; when it reaches or falls below the ceiling, delete the entry.
   The ledger may only shrink. The checker's `--report` mode lists the
   reclaimable entries and any recorded headroom, so the ledger cannot
   accumulate stale slack. A fully repaid ledger is the goal state: when every
   recorded file has been split back under its ceiling, delete the last entries
   in the same commit (the groups stay present as empty arrays with their
   provenance reason); the groups exist to explain provenance, not because a
   debt is permanent.
4. **A recorded file must still exist.** A missing path is red until the entry
   is updated or removed; a moved or deleted file is a ledger edit, not a
   silent exception.
5. **The provenance groups stay truthful.** An `inventory` entry below the
   inventory line, a documentation page in the inventory, or an `adoptionBand`
   entry at or below its category ceiling is a malformed baseline and refuses
   the scan. This is what makes the group definitions machine-checked instead
   of prose; the adoption commit and the scan count stay recorded provenance
   (rule 3 accounts for the only legitimate ledger movement).

The ledger itself is a machine-generated config artifact, not handwritten
source; it is intentionally excluded from the ceilings (JSON is not scanned).

## How to split (behaviour-preserving)

Every split follows the repository's simplification discipline: understand
before touching, preserve behaviour exactly, follow project conventions, change
one thing at a time, and run tests after each extraction. A line count is the
trigger for the split, never the plan for it.

1. **Understand the file.** Read its header, its callers and its call graph,
   and its tests; check `git log` for why it became large. A giant file is
   usually several responsibilities that accreted, or one mechanism whose parts
   are all genuinely coupled.
2. **Pick a seam the code already has.** Use an existing module boundary, a
   codegen phase, a data-flow stage, or a semantic grouping of functions —
   never an arbitrary `line 300` cut. Names come from the domain, not from
   `part1`/`part2`.
3. **Move the code and update importers.** Keep the exported surface and
   behaviour identical: a split is a move, not a rewrite. Prefer deleting the
   old implementation over leaving a forwarding shim; a re-export facade is
   only acceptable where a package's public entry must stay stable, and then it
   carries the same retirement discipline as any other compatibility layer.
4. **Split tests by describe area.** Each sibling test file owns one area;
   shared fixtures move to an explicitly named helpers module. Do not duplicate
   fixtures to dodge the ceiling.
5. **Split documentation by topic.** One page per topic, cross-linked, with the
   architecture index regenerated (`docs-index:write`); a page that outgrows
   the ceiling is usually two topics.
6. **Verify.** Run the affected test project, then `node
   tools/repo/check-file-size.ts` (or `pnpm check`), and update the ledger
   entry in the same commit. The dependency graph and the export surface must
   be unchanged or reviewed as a separate change.

Splitting a file to satisfy the number while keeping the same tangle (moving
lines, renaming modules, adding re-export layers) does not repay the debt and
is rejected in review.

## Running the check

```sh
pnpm run check:file-size           # the checker on the current tree
node tools/repo/check-file-size.ts --report .artifacts/file-size-report.md
```

The checker runs in the root `check` chain — which PR CI executes as
`vp run check` — and in the release gate's `boundaries` phase, the phase that
already runs the cheap repository checks (`seams:check`,
`output-discipline:check`, `constitution-parity:check` and neighbours). It fails
closed on an unreadable or malformed baseline, an unreadable tree listing, an
empty scan, a missing recorded file, a new over-ceiling file, and a recorded
file that grew.
Failures print `FAIL file-size/<kind>: <path>: <detail>`; a passing run prints
one summary line.

Report mode writes the largest files, each ledger entry's headroom, the
reclaimable entries and the declared generated exemptions to a file artifact;
stdout stays one line, per the constitution's output discipline.

## What this policy does not claim

- It is not a code-quality metric: a 300-line file can be worse than a
  599-line one. It bounds scope, not style.
- It does not prove an architecture is reasonable; the ceiling is one hygiene
  constraint among the design principles (P1–P8), not a substitute for them.
- It does not retire itself. The ledger shrinks as split phases land,
  and the policy stays; only a later ADR can amend the ceilings, the covered
  roots or the ledger protocol.
- It does not compare the live tree with the adoption scan count. `scannedFiles`
  is the classified-file census of a clean checkout at `adoptionCommit`
  (the same discovery the checker uses), reproducible there; the tree is
  expected to grow, so only the ledger entries, never the adoption count, are
  enforced against today's scan.

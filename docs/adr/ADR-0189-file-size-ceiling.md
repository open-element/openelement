# ADR-0189: File-size ceilings

- Status: ACCEPTED
- Date: 2026-12-01

## Decision as amended on 2026-12-15

Large files can hide unrelated responsibilities and make dependencies hard to
review. Limit handwritten source to 600 physical lines per file, tests to
1,000. Apply each ceiling to every covered code file.
Only specific generated outputs may be excluded.

The [file-size policy](../architecture/file-size-policy.md) defines scope and
how to split files. The checker and its report share one classification and
one set of limits in `tools/repo/file-size-policy.ts`. Both the root check
and release gate enforce them. Changes to limits, exclusions or covered
roots require an ADR amendment and corresponding policy and test changes.

## Amendment on 2026-12-15

The original decision capped Markdown under `docs/` at 500 physical lines.
Remove that documentation ceiling. A release plan, decision record, guide
or blog post may need a single continuous argument, examples and evidence.
Splitting it at a fixed length can separate a decision from its rationale.
Review organization and navigation, and keep lint, index and link checks.
The source and test thresholds and their existing path coverage stay intact.

## Consequences

Reviewers still assess cohesion, dependency direction and ownership under
the [design principles](../architecture/design-principles.md). Keep behavior,
exports and generated output stable during a split under [ADR-0160](./ADR-0160-architecture-debt-repayment.md).
Moving code behind forwarding modules or compressing it to fit defeats the
purpose of the rule.

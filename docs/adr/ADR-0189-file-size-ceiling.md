# ADR-0189: File-size ceilings

- Status: ACCEPTED
- Date: 2026-12-01

## Decision

Large files can hide unrelated responsibilities and make dependencies hard to
review. Limit handwritten source to 600 physical lines per file, tests to
1,000 and documentation to 500. Apply each ceiling to every covered file.
Only specific generated outputs may be excluded.

The [file-size policy](../architecture/file-size-policy.md) defines scope and
how to split files. The checker and its report share one classification and
one set of limits in `tools/repo/file-size-policy.ts`. Both the root check
and release gate enforce them. Changes to limits, exclusions or covered
roots require an ADR amendment and corresponding policy and test changes.

## Consequences

Reviewers still assess cohesion, dependency direction and ownership under
the [design principles](../architecture/design-principles.md). Keep behavior,
exports and generated output stable during a split under [ADR-0160](./ADR-0160-architecture-debt-repayment.md).
Moving code behind forwarding modules or compressing it to fit defeats the
purpose of the rule.

# ADR-0200: Review module boundaries by responsibility

- Status: ACCEPTED
- Date: 2026-12-18

## Decision

Retire the former file-size ceilings (their record is preserved in Git history). Remove the source and
test line counters, report, exclusions and enforcement in check and release.
The required CI jobs and behavioral checks remain in place.

A fixed line limit encouraged extracting a constant into a test helper with
one consumer. It also counted explanatory comments against implementation
size. Neither measurement identifies a second writer or a dependency cycle.

## Review

Keep a private detail with its consumer. Split when the resulting unit owns
an independent behavior or protects a dependency boundary. Review large
modules for unrelated responsibilities and small ones for unnecessary
indirection. Retain public entry points and test the behavior from the
consumer side. Reviewers now make this judgment without an automatic size
warning. Aggregate size measurements for release comparisons remain useful.

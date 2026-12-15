# ADR-0192: One design review for people and agents

- Status: ACCEPTED (review guidance)
- Date: 2026-12-15

## Context

Portability, usable HTML and machine-readable output cross package boundaries.
Separate instructions for agents and humans can diverge on which consumer
matters and what evidence a change needs.

## Decision

Use the [five design questions](../architecture/design-principles.md#five-design-questions)
as an entry point to P1–P8. Keep the existing constituency order and the
four-question review gate. The [developer guide](../../DEVELOPER.md) and
[agent contract](../agent-contract.md) point to the same constitution. The tracked root
[AGENTS.md](../../AGENTS.md) directs agents to that shared guide. Developer
standards apply equally regardless of who does the work. This guidance assigns
no agent roles.

## Consequences

For example, a documentation producer may depend on one build host. Verify
that an independent consumer can read its output without loading that producer,
and that the published data agrees with the rendered HTML. This decision
selects no generator and makes no additional runtime support commitment.

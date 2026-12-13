# ADR-0175: Alpha16a M07 claim behavior decisions and the document current view

- Status: ACCEPTED
- Date: 2026-11-10
- Owner ruling: 2026-11-10 (physical separation of active and retired documents; M07 claim-failure retry; mount-only marker suppression)
- Related: ADR-0173, ADR-0174

## Context

The main line carried several superseded readings of the same Alpha16a decisions
beside their successors, so every session had to re-adjudicate which text was in
force. The owner ruled physical separation on 2026-11-10. A first revision
proposed a hand-written `docs/TRUTH.md` current-read entry; review rejected that
shape, because a hand-maintained copy of facts the repository already owns is a
second source of truth and violates P6, and it drifted on the day it landed (an
independent audit found 24 active documents missing from its table and three of
its own statements false at its head).

## Decision

**D-1 — M07 claim failure allows bounded retry (behavior).** A failed claim must
release the reservation, roll back committed range tombstones and the success
cursor, and release owners/cleanups, so the same parent can be claimed again.
Borrowed SSR nodes are never deleted; whole-claim byte restoration remains out of
scope.

**D-2 — Suppress mount-only markers (behavior).** The generator must emit
`oe:r:` / `oe:/r:` marker pairs only when a claim function is emitted for that
tree. This keeps pure mounts free of inert comment nodes.

**D-3 — One current view by physical separation (governance).** The authority is
the record, the view is generated:

- every governing document in `docs/architecture/` (and `docs/agent-contract.md`)
  carries its own front matter — `status: active | historical`, `topic:`,
  `summary:`; the zh twin carries `translation_of:`;
- ADRs keep their own `- Status:` banner and the `docs/adr/README.md` registry,
  enforced by `adr-index:check`;
- `@openelement/tools-repo#docs-index:write` generates the architecture index
  from these records. `docs-index:check` checks the generated block, document
  metadata, active topic uniqueness and relative links.
- Git history preserves removed documents.

## Consequences

- D-1 and D-2 are approved targets: their implementation and fixed-SHA evidence
  land with the M07 bounded-recovery slice (M07-4) and the M07 protocol record
  (M07-5), not in the change that recorded this ADR.
- A hand edit to the generated index or missing front matter fails the check.
- No product source, ABI, release state, version, tag or publication is affected
  by this ADR. Alpha16a creates no version, tag or publication claim.

## Prior art (P7.4)

Added 2026-11-15 to complete the P7 four-question record; no decision text changes.

**D-1 — bounded retry on claim failure.** The nearest mature precedent is
database transaction retry semantics: roll back to a savepoint, release the
locks the attempt holds, and retry the unit — never leave the storage half
mutated by a failed attempt. D-1 copies that shape exactly: a failed claim
releases the reservation, rolls back committed range tombstones and the success
cursor, and releases owners/cleanups, so the same parent can be claimed again.
The second precedent is the idempotent-consumer pattern in stream processing
(Kafka-style offset semantics): a consumer commits its checkpoint only after
processing succeeds, so a failure leaves the offset in place and redelivery can
re-process the same record — the same commit-only-on-success contract as the
claim cursor, with the same at-least-once tolerance on the parent. The
deliberate difference from both: the "storage" here is live server-rendered
DOM, so the rollback has a hard floor the precedents do not — borrowed SSR
nodes are never deleted, and whole-claim byte restoration stays out of scope.
The nearest hydration-retry precedent, React's mismatch fallback, deliberately
takes the opposite branch (discard the server DOM and re-render client-side);
D-1 keeps first-paint DOM alive through recovery instead.

**D-2 — suppress mount-only markers.** The nearest precedent is
compilation-mode conditional emission in the SSR-capable frameworks: Angular's
and React's streaming/hydration comment markers (`<!--$-->` boundaries, the
hydration-annotated comment nodes) are emitted by the server build because the
client reconciler consumes them, and Marko/Solid emit hydration bookkeeping
only in the SSR compilation where hydration will read it. D-2 takes the same
consumer-driven rule one step tighter than any of them: markers are emitted
only when a claim function is emitted FOR THAT TREE, so a pure-mount tree
carries no inert comment nodes at all — a no-JS page carries no protocol
residue, not merely a harmless one. The deliberate boundary stated alongside:
the marker/seed private contract stays OPEN until M08 introduces a real SSR
producer, so no compatibility promise is being made to an ecosystem precedent
yet.

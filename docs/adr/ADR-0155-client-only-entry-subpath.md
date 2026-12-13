# ADR-0155: The `client-only` entry subpath and the claim executor seam

- Status: ACCEPTED (2026-09-22), AMENDED 2026-10-12 and 2026-11-28

## Context

The generic Part Program executor bundled both fresh mounting and adoption
of server-rendered DOM. A compiler that could prove every first connection
started with an empty root could omit the claim executor from that graph.

## Decision

The compiler selected `./client-only` only under that proof. A first
connection to server markup still required claim. Reconnecting to DOM
already owned by the instance could rearm bindings after verifying ownership.
A reconnect alone did not establish that the first mount was safe.

## Retirement condition (P5)

The original alternatives were native per-page conditional exports or full
static lowering that eliminated the need for claim. The first did not occur.
On 2026-11-28 the owner accepted the operative reading of the second
condition. Generated components own adoption of declarative shadow DOM, so
the shared executor and its entry variant could be deleted together.
Adoption remains necessary, and literal satisfaction of the second condition
is not claimed. [ADR-0184](./ADR-0184-alpha17-emitted-runtime-entry-retirement.md)
records the removal.

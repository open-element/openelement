# ADR-0183: One reactive contract for the generated lane — one engine, one subscription wiring, one lifecycle scope, one derived-state contract

- Status: ACCEPTED (owner decision 2026-11-20), AMENDED 2026-12-02

## Context

A separate props invalidation counter duplicated signal ownership. It also
made it difficult to reason about subscription cleanup when an instance
reconnected. Generated components use one dependency graph for derived
values, bindings and author effects.

## Decision

**D-1. One engine.** `@preact/signals-core` behind `SignalEngine` is the only reactive engine in the framework. No second engine, no framework-private tracker, no DOM-diffing layer. `computed` and `effect` come from the same engine the signals come from.

**D-2. One subscription wiring.** `bindSignalWrites` / `guardUpdate` (the `runtime/bindings.ts` seam) is the only place a slot, a derived node or an author effect subscribes to a signal, and every subscription is released by the owning lifecycle scope. A mechanism that needs a *second* invalidation channel (a counter, a manual dirty flag, a hand-rolled listener) is a defect against this record.

**D-3. One lifecycle scope.** `instance` → `connection` → `projection` (`lifetime-scope.ts` + `instance-ledger.ts`) is the only lifetime hierarchy. Any derived node, subscription or retained record binds to one of those scopes; nothing reactive is element-lifetime by accident.

**D-4. One derived-state contract.** Derived state is authored as `const x = computed(() => expr)` and has one semantics across the lane:

- subject to the same binding-provenance admission as the lifecycle intrinsics (a top-level `computed(...)` in the component setup, canonical named import, aliases followed);
- erased by the compiler into an **instance-retained derived node** over the same engine, never a runtime dispatcher and never a hook-order slot;
- lazy, and cut by `Object.is` equality (`@preact/signals-core` semantics) so an equal recomputation does not propagate;
- read-only; assigning to it is a compiled diagnostic, not a runtime error;
- released with the owning scope; a reconnect re-creates it with the new connection, the retained instance keeps what the instance owns;
- **one evaluation per render on the server** (SSR builds no reactive graph and caches nothing across requests, matching the existing per-request setup evaluation);
- declaration-order and cycle errors fail closed at the authored span, exactly like the lifecycle intrinsics' placement verdicts.

**D-5. One props owner.** `createTrackedProps` owns the tracked record
and its version signal. The shell writes through this record. Hostless
consumers use the bindings supplied by their owner.

**D-6. Preserve defining-scope dependencies.** A child getter can read a
signal in its parent's scope without replacing the child record. Keep
per-read getters and forward those sources through `propDeps` so that
parent writes reach the child.

**D-7. Verify ownership.** Register the boundary in the
[seam inventory](../architecture/seams.md). Consumer tests must exercise
mount, claim, updates, reconnect and release, including derived reads
and cross-component props.

## Amendment (2026-12-02): field-level props invalidation

A title-only write in the coarse implementation also ran the root’s condition
and list expressions. In Chromium the mounted fixture read title twice,
condition once and items once. The claimed fixture read title once and
condition once. These counts justified narrowing the subscription for a known
field.

The resolver records every statically named field of a props parameter that
a binding reads. A destructured argument carries the original member name.
An escaped record, a computed key or a method or tag that receives the record
as its receiver keeps a whole-record subscription. A prop-driven keyed list
includes the outer props read by its key in that list’s subscription. Keys for
lists driven by other sources retain their existing evaluation schedule.

The shell’s backing rows are independent stored values. One props record
creates field signals on demand, and the generated mount and claim subscribe
to the same engine through the existing lifecycle owner. A child retains its
per-read getters and forwards the defining-scope sources of the selected
fields, including through the next component reference. A write that affects
several selected fields publishes one transaction and refreshes a binding
once. Reconnecting claims the retained snapshot before refreshing the fields
whose live values changed.

`propDepsFor` selects the dependencies for a set of fields. Whole-record
reads use `propsChanged` and `propDeps` through the same subscription owner.

Arbitrary backing records can carry accessors whose result depends on sibling
fields through their receiver. Those records use whole-record invalidation.
Replacing an arbitrary record publishes all known fields once. The
replacement never enumerates the new backing or evaluates a getter to infer
equality. Value equality on a shell field write still uses `Object.is`.

## Retirement condition (P5)

The owner can retire the `computed` intrinsic once platform signals provide
equivalent semantics across supported browsers and cover every shipped
component. Record the public interface snapshot and pass `gate:source` and
`gate:release` at one SHA.

Retire `createTrackedProps` when the platform signal directly backs props and
both the leaf and shell consumers read it directly. The owner removes the
seam row and verifies `gate:source` at the same SHA.

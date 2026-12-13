# ADR-0184: Alpha17 retires the emitted-runtime entry variants and their public subpaths

- Status: ACCEPTED
- Date: 2026-11-28

## Decision

The owner authorized removal of the emitted Part Program runtime in #1824.
The package exports map and module graph now express that removal directly.
The compiler emits component-specific code, eliminating the need to select
between variants of a shared executor. Deleted subpaths have no aliases.
Stale imports fail resolution.

## Retirement authority

- [ADR-0155](./ADR-0155-client-only-entry-subpath.md) condition 2 applies
  under the owner-ratified reading. Generated components adopt server DOM
  without a shared claim executor.
- [ADR-0166](./ADR-0166-regions-axis-entry-subpaths.md) condition 2 applies
  under the same reading. The Part Program grammar is gone. Generated code
  still reconciles dynamic conditions and lists.
- Neither decision relies on native conditional exports or claims literal
  elimination of dynamic behavior. The owner authorized these removals
  explicitly.
- [ADR-0177](./ADR-0177-internal-artifact-resolution-subpaths.md) loses
  the runtime entry with its target module. This makes no claim that the
  retirement predicate for the remaining internal entries was met.

## Scope

The four entries accounted for 370 `publicSymbols` in the interface
snapshot at removal. Counts are per entry and can include repeated symbols.

| Entry removed | Target module | Base | Head | Delta |
| --- | --- | --- | --- | --- |
| `@openelement/element` `./client-only` | `./src/client-only.ts` | 93 | absent | −93 |
| `@openelement/element` `./no-blocks` | `./src/no-blocks.ts` | 93 | absent | −93 |
| `@openelement/element` `./base` | `./src/base.ts` | 93 | absent | −93 |
| `@openelement/element` `./internal/compiled/runtime` | `./src/internal/compiled/runtime.ts` | 91 | absent | −91 |
| **Subtotal** | | **370** | **0** | **−370** |

[ADR-0190](./ADR-0190-generated-component-capabilities.md) governs the
root, `./document-services` and `./lifecycle` capabilities. Internal
generated-element and leaf-runtime resolution remains an exception to
ADR-0137 under ADR-0177.

Use the [current interface snapshot](../release/public-interface-snapshot.json)
for the active package surface. This decision does not freeze the ABI,
qualify mixed artifacts, establish milestone completion or authorize
publication.

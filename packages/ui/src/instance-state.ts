/**
 * Per-host mutable state for the compiled UI primitives — public compatibility
 * facade over the ONE store in `host-state.ts`.
 *
 * The store itself moved to `host-state.ts` when the three module-level stores
 * (these untyped slots, the copy-feedback timer map, the machines' own
 * conventions) were consolidated behind scoped, typed schemas with an explicit
 * reset (S2-09). These two exports keep their published signatures because
 * islands import them through the `./instance-state` subpath to stay
 * tree-shakeable; product modules use the scoped face instead.
 */

import { readHostSlot, writeHostSlot } from './host-state.ts';

/** Read the host's `key` slot, initializing it with `init()` on first use. */
export function readInstanceState<T>(host: object, key: string, init: () => T): T {
  return readHostSlot(host, key, init);
}

/** Overwrite the host's `key` slot. */
export function writeInstanceState(host: object, key: string, value: unknown): void {
  writeHostSlot(host, key, value);
}

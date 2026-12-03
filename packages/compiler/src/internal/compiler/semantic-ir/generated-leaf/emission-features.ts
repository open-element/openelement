/**
 * Module-wide feature gates that decide which optional host channels the
 * generated module header and host literals carry.
 *
 * Split out of `emission.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import type { EmitState } from './emission-state.ts';

/**
 * Whether any component in the module registers an `onError` handler
 * (`16b-EB`). The registration AND the update-phase sink ride the host-record
 * literals only for such a module, so every other module keeps its exact bytes
 * (including every `guardUpdate` call, which stays a two-name call).
 */
export function moduleUsesErrorBoundary(state: EmitState): boolean {
  for (const component of state.componentByName.values()) {
    if (component.lifecycle.some((hook) => hook.kind === 'error')) return true;
  }
  return false;
}

/**
 * Build-only carrier for the ADR-0207 liveness classification ledger.
 *
 * Kept off the public `OpenElementBuildContext` class shape (the context is
 * part of the released router interface) through a module-local WeakMap owned
 * by the internal build pipeline. Every value dies with its context.
 */
import type { ComponentLivenessFact } from '@openelement/compiler';

const ledgers = new WeakMap<object, readonly ComponentLivenessFact[]>();

export function setComponentLivenessLedger(
  context: object,
  facts: readonly ComponentLivenessFact[],
): void {
  ledgers.set(context, facts);
}

export function componentLivenessLedger(context: object): readonly ComponentLivenessFact[] {
  return ledgers.get(context) ?? [];
}

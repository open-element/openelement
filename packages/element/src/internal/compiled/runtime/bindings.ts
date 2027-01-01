/**
 * Neutral write-subscription and guarded-update plumbing for the generated-code
 * runtime primitives (`leaf-runtime.ts`, `props.ts`, `shell-class.ts`).
 *
 * @module ./bindings.ts
 */

import type { SignalLike } from '@openelement/protocol/signal';
import {
  frameworkError,
  RUNTIME_MESSAGES_ENABLED as verbose,
  SUBSCRIPTION_INVALID_ERROR_CODE,
} from '@openelement/protocol/errors';
import type { LifetimeScope } from '../lifetime-scope.ts';
import { runUntracked } from '../../signal/preact-engine.ts';
import { subscribeSkippingInitialEmission } from '../../core/subscribe.ts';
import { recordSubscriptionOpened, recordSubscriptionClosed } from './observability.ts';

// Production client builds replace this identifier; Node, dev and tests retain probes.
declare const OE_RUNTIME_PROBE: boolean | undefined;

/**
 * Subscribe to FUTURE writes only, on a scope's lifetime.
 *
 * Preact's adapter delivers a synchronous initial effect; a conforming lazy
 * engine may not. Only that exact subscription-time echo (a delivery equal to
 * the value read at subscribe time) is ignored, so a lazy engine's first real
 * write is never lost. The subscription is released with the scope, and an
 * update that arrives after disposal is dropped.
 *
 * `name` is used only for the coded failure when an engine returns something
 * that is not an unsubscribe function.
 */
export function bindSignalWrites(
  scope: LifetimeScope,
  signal: SignalLike<unknown>,
  name: string,
  fn: (value: unknown) => void,
): void {
  const unsub = subscribeSkippingInitialEmission(signal, (value) => {
    if (!scope.disposed) fn(value);
  });
  if (typeof unsub !== 'function') {
    throw frameworkError(
      SUBSCRIPTION_INVALID_ERROR_CODE,
      verbose
        ? `[compiled-runtime] signal "${name}" returned an invalid unsubscribe`
        : SUBSCRIPTION_INVALID_ERROR_CODE,
      { phase: 'render' },
    );
  }
  recordSubscriptionOpened();
  if (typeof OE_RUNTIME_PROBE === 'undefined' || OE_RUNTIME_PROBE) {
    scope.add(() => {
      recordSubscriptionClosed();
      unsub();
    });
  } else {
    scope.add(unsub);
  }
}

/**
 * Run a generated branch/entry builder without letting its initial value reads
 * become dependencies of the enclosing write subscription.
 *
 * A condition refresh runs inside the test signal's effect. Creating the selected
 * branch there also evaluates that branch's dynamic slots and opens their own
 * subscriptions. Without this boundary, one slot's `label.value` read would join
 * the enclosing test subscription, so a label write would re-run the branch
 * refresh (and rebuild the branch) even though the test did not change. The
 * branch's own subscriptions are created inside the callback and still track
 * their signals independently; only the enclosing subscription's dependency
 * capture is suppressed.
 */
export { runUntracked };

/**
 * Wrap one Block update callback with the update-phase isolation contract
 * (#1375): a throw is reported to the supplied sink (the kernel's
 * CompiledErrorBoundary) and not rethrown, so the failing write never escapes
 * into the signal writer's stack and the subscription stays live for the next
 * write. With no sink the propagating behavior is kept.
 */
export function guardUpdate(
  fn: (value: unknown) => void,
  onError?: (error: unknown) => void,
): (value: unknown) => void {
  return (value) => {
    try {
      fn(value);
    } catch (error) {
      if (!onError) throw error;
      onError(error);
    }
  };
}

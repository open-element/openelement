/**
 * The ONE "subscribe past the engine's synchronous first emission" helper.
 *
 * The configured signal engine (Preact signals-core) delivers a synchronous
 * initial effect run: a callback registered with `subscribe` is invoked once
 * immediately with the current value. That echo is not a write; callers that
 * already delivered the current value (bindings snapshot it, the context
 * bridge notifies it explicitly) must not react to it, while a lazy engine
 * that never emits it must not lose its first real write.
 *
 * The suppression is therefore exact: only a delivery that happens INSIDE the
 * `subscribe` call and equals the value read just before subscribing is
 * dropped. A first callback carrying a different value is a real change and is
 * delivered. The shared helper keeps the three subscription sites
 * (`bindings.ts` write subscriptions, the compiled-context bridge and the
 * Community Context Protocol provider listener) on one rule instead of three
 * hand-rolled `subscribing` flags that can drift.
 *
 * @module ./subscribe.ts
 */

import type { SignalLike, Unsubscribe } from '@openelement/protocol/signal';

/** Subscribe to FUTURE writes only; the subscription-time echo is ignored. */
export function subscribeSkippingInitialEmission<T>(
  signal: SignalLike<T>,
  callback: (value: T) => void,
): Unsubscribe {
  const initial = signal.value;
  let subscribing = true;
  const unsubscribe = signal.subscribe((value) => {
    if (subscribing && Object.is(value, initial)) return;
    callback(value);
  });
  subscribing = false;
  return unsubscribe;
}

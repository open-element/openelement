/**
 * The shared "subscribe past the engine's synchronous first emission" rule
 * (S1-10). The three product sites (write bindings, compiled-context bridge,
 * Community Context Protocol provider listener) all call this helper, so the
 * pins here are the contract they rely on: an engine echo equal to the snapshot
 * is dropped, a lazy engine's first real write is delivered, and a real change
 * emitted synchronously is delivered.
 */
import { expect, test } from 'vitest';
import type { SignalLike, Unsubscribe } from '@openelement/protocol/signal';
import { subscribeSkippingInitialEmission } from '../../src/internal/core/subscribe.ts';
import { signal } from '../../src/internal/signal/preact-engine.ts';

/** A minimal protocol signal, cast around the runtime brand the helper never reads. */
function fakeSignal(
  initial: number,
  syncEcho: boolean | number = true,
): {
  readonly handle: SignalLike<number>;
  emit(value: number): void;
  readonly subscriptions: number;
} {
  const callbacks = new Set<(value: number) => void>();
  const box = {
    value: initial,
    subscribe(fn: (value: number) => void): Unsubscribe {
      callbacks.add(fn);
      if (syncEcho !== false) fn(typeof syncEcho === 'number' ? syncEcho : initial);
      return () => callbacks.delete(fn);
    },
  };
  return {
    handle: box as unknown as SignalLike<number>,
    emit(value: number): void {
      box.value = value;
      for (const fn of [...callbacks]) fn(value);
    },
    get subscriptions(): number {
      return callbacks.size;
    },
  };
}

test('the subscribe-time echo of the pre-read value is not delivered', () => {
  const handle = fakeSignal(5);
  const seen: number[] = [];
  const unsubscribe = subscribeSkippingInitialEmission(handle.handle, (value) => seen.push(value));
  expect(seen).toEqual([]);
  handle.emit(6);
  expect(seen).toEqual([6]);
  unsubscribe();
  expect(handle.subscriptions).toBe(0);
});

test('a lazy engine loses no first real write', () => {
  const handle = fakeSignal(1, false);
  const seen: number[] = [];
  subscribeSkippingInitialEmission(handle.handle, (value) => seen.push(value));
  expect(seen).toEqual([]);
  handle.emit(2);
  expect(seen).toEqual([2]);
});

test('a synchronous delivery carrying a different value is a real change', () => {
  const handle = fakeSignal(1, 2);
  const seen: number[] = [];
  subscribeSkippingInitialEmission(handle.handle, (value) => seen.push(value));
  expect(seen).toEqual([2]);
});

test('a real Preact signal: writes after subscribe are delivered, the echo is not', () => {
  const source = signal(10);
  const seen: number[] = [];
  const unsubscribe = subscribeSkippingInitialEmission(source, (value) => seen.push(value));
  expect(seen).toEqual([]);
  source.value = 11;
  source.value = 12;
  expect(seen).toEqual([11, 12]);
  unsubscribe();
  source.value = 13;
  expect(seen).toEqual([11, 12]);
});

test('the helper returns a working unsubscribe for the compiled-context bridge', () => {
  const source = signal(0);
  let calls = 0;
  const unsubscribe = subscribeSkippingInitialEmission(source, () => {
    calls += 1;
  });
  source.value = 1;
  expect(calls).toBe(1);
  unsubscribe();
  source.value = 2;
  expect(calls).toBe(1);
});

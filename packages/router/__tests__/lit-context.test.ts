import { describe, expect, test, vi } from 'vitest';
import {
  attachContextProvider,
  createContext,
  signal,
  type WritableSignal,
} from '@openelement/element';
import { LitContextController } from '../src/lit-hydrate.ts';
import {
  TestDocument,
  type TestElement,
} from '../../element/__tests__/compiled-runtime/test-dom.ts';

function asElement(node: TestElement): HTMLElement {
  return node as unknown as HTMLElement;
}

interface LitHost extends HTMLElement {
  updates: number;
}

function asLitHost(node: TestElement): LitHost {
  const host = asElement(node) as LitHost;
  host.updates = 0;
  host.addController = () => {};
  host.removeController = () => {};
  host.requestUpdate = () => {
    host.updates += 1;
  };
  return host;
}

interface ContextRequestLike<T> extends Event {
  context: symbol;
  contextTarget: EventTarget;
  callback: (value: T, unsubscribe?: () => void) => void;
  subscribe: boolean;
}

describe('LitContextController — zero-dependency WCCG ReactiveController', () => {
  test('requests an ancestor OE signal provider and syncs both directions', () => {
    const document = new TestDocument();
    const context = createContext<WritableSignal<number> | undefined>(
      Symbol.for('oe.test.quantity'),
      undefined,
    );
    const provider = document.createElement('x-provider');
    const hostNode = document.createElement('x-lit-lane');
    provider.appendChild(hostNode);
    const quantity = signal(3);
    const release = attachContextProvider(asElement(provider), context, quantity);

    const host = asLitHost(hostNode);
    const controller = new LitContextController(host, context, { fallback: 1 });
    expect(controller.value, 'fallback before connect').toEqual(1);
    expect(controller.signal).toBeUndefined();

    controller.hostConnected();
    expect(controller.value, 'the ancestor provider wins on connect').toEqual(3);
    expect(controller.signal).toBe(quantity);
    expect(host.updates, 'resolved value differing from the fallback triggers an update').toEqual(
      1,
    );

    // Lit -> shared signal: set() writes the provider's signal and re-renders.
    expect(controller.set(5)).toBe(true);
    expect(quantity.value).toEqual(5);
    expect(controller.value).toEqual(5);
    expect(host.updates).toEqual(2);

    // Shared signal -> Lit: the provider's signal notifies the controller.
    quantity.value = 8;
    expect(controller.value).toEqual(8);
    expect(host.updates).toEqual(3);

    // Replacing the provider with a new signal detaches the old subscription.
    const replacement = signal(10);
    const releaseReplacement = attachContextProvider(asElement(provider), context, replacement);
    expect(controller.value).toEqual(10);
    expect(controller.signal).toBe(replacement);
    const updatesAfterReplacement = host.updates;
    quantity.value = 99;
    expect(controller.value, 'old signal no longer drives the controller').toEqual(10);
    expect(host.updates).toBe(updatesAfterReplacement);
    replacement.value = 11;
    expect(controller.value).toEqual(11);
    expect(host.updates).toBe(updatesAfterReplacement + 1);

    controller.hostDisconnected();
    releaseReplacement();
    release();
  });

  test('supports a plain OE context value with provider re-provide updates', () => {
    const document = new TestDocument();
    const context = createContext<number>(Symbol('oe.test.plain'), 0);
    const provider = document.createElement('x-provider');
    const hostNode = document.createElement('x-lit-lane');
    provider.appendChild(hostNode);
    attachContextProvider(asElement(provider), context, 1);

    const host = asLitHost(hostNode);
    const controller = new LitContextController(host, context, { fallback: 0 });
    controller.hostConnected();
    expect(controller.value).toEqual(1);
    expect(controller.signal).toBeUndefined();
    expect(host.updates).toEqual(1);

    attachContextProvider(asElement(provider), context, 2);
    expect(controller.value).toEqual(2);
    expect(host.updates).toEqual(2);
    expect(controller.set(9), 'plain contexts expose no writable signal').toBe(false);
    controller.hostDisconnected();
  });

  test('falls back locally when no ancestor provider answers', () => {
    const document = new TestDocument();
    const context = createContext<number>(Symbol('oe.test.absent'), 0);
    const hostNode = document.createElement('x-lit-lane');
    const host = asLitHost(hostNode);
    let fallback = 4;
    const controller = new LitContextController(host, context, { fallback: () => fallback });
    expect(controller.value).toEqual(4);
    controller.hostConnected();
    expect(controller.value).toEqual(4);
    expect(controller.signal).toBeUndefined();
    expect(host.updates).toEqual(0);
    fallback = 6;
    expect(controller.value).toEqual(6);
    expect(controller.set(7)).toBe(false);
    controller.hostDisconnected();
  });

  test('disconnect releases both the provider bridge and the signal subscription exactly once', () => {
    const document = new TestDocument();
    const context = createContext<WritableSignal<number> | undefined>(
      Symbol('oe.test.cleanup'),
      undefined,
    );
    const provider = document.createElement('x-provider');
    const hostNode = document.createElement('x-lit-lane');
    provider.appendChild(hostNode);
    let value = 3;
    const listeners = new Set<(next: number) => void>();
    const unsubscribeSignal = vi.fn();
    const fakeSignal = {
      get value(): number {
        return value;
      },
      set value(next: number) {
        value = next;
        for (const listener of [...listeners]) listener(next);
      },
      subscribe(callback: (next: number) => void): () => void {
        listeners.add(callback);
        callback(value);
        return () => {
          listeners.delete(callback);
          unsubscribeSignal();
        };
      },
    };
    let providerUnsubscribes = 0;
    let requests = 0;
    let lastRequest: ContextRequestLike<WritableSignal<number> | undefined> | undefined;
    provider.addEventListener('context-request', (event: unknown) => {
      const request = event as ContextRequestLike<WritableSignal<number> | undefined>;
      if (request.context !== context.key) return;
      requests += 1;
      lastRequest = request;
      request.stopImmediatePropagation();
      request.callback(fakeSignal, () => {
        providerUnsubscribes += 1;
      });
    });

    const host = asLitHost(hostNode);
    const controller = new LitContextController(host, context, { fallback: 3 });
    controller.hostConnected();
    expect(requests).toEqual(1);
    expect(lastRequest?.contextTarget).toBe(host);
    expect(lastRequest?.subscribe).toBe(true);
    expect(controller.value).toEqual(3);
    expect(listeners.size).toEqual(1);
    expect(unsubscribeSignal).toHaveBeenCalledTimes(0);
    expect(providerUnsubscribes).toEqual(0);
    expect(host.updates).toEqual(0);

    fakeSignal.value = 4;
    expect(controller.value).toEqual(4);
    expect(host.updates).toEqual(1);

    controller.hostDisconnected();
    expect(listeners.size, 'signal subscription released').toEqual(0);
    expect(unsubscribeSignal).toHaveBeenCalledTimes(1);
    expect(providerUnsubscribes, 'provider bridge released').toEqual(1);
    expect(host.updates).toEqual(1);

    // Repeated disconnect is idempotent; detached signal writes cannot update.
    controller.hostDisconnected();
    expect(unsubscribeSignal).toHaveBeenCalledTimes(1);
    expect(providerUnsubscribes).toEqual(1);
    fakeSignal.value = 5;
    expect(controller.value, 'disconnected value falls back').toEqual(3);
    expect(host.updates).toEqual(1);

    // Reconnect re-requests context and installs one fresh subscription.
    controller.hostConnected();
    expect(requests).toEqual(2);
    expect(listeners.size).toEqual(1);
    expect(controller.value).toEqual(5);
    expect(host.updates).toEqual(2);
    fakeSignal.value = 6;
    expect(controller.value).toEqual(6);
    expect(host.updates).toEqual(3);

    controller.hostDisconnected();
    expect(listeners.size).toEqual(0);
    expect(unsubscribeSignal).toHaveBeenCalledTimes(2);
    expect(providerUnsubscribes).toEqual(2);
  });

  test('two independent scopes on one page stay completely isolated', () => {
    const document = new TestDocument();
    const context = createContext<WritableSignal<number> | undefined>(
      Symbol.for('oe.test.isolated-scope'),
      undefined,
    );
    const providerOne = document.createElement('x-scope-one');
    const providerTwo = document.createElement('x-scope-two');
    const hostOne = document.createElement('x-lit-one');
    const hostTwo = document.createElement('x-lit-two');
    providerOne.appendChild(hostOne);
    providerTwo.appendChild(hostTwo);
    const quantityOne = signal(3);
    const quantityTwo = signal(7);
    attachContextProvider(asElement(providerOne), context, quantityOne);
    attachContextProvider(asElement(providerTwo), context, quantityTwo);

    const litHostOne = asLitHost(hostOne);
    const litHostTwo = asLitHost(hostTwo);
    const controllerOne = new LitContextController(litHostOne, context, { fallback: 0 });
    const controllerTwo = new LitContextController(litHostTwo, context, { fallback: 0 });
    controllerOne.hostConnected();
    controllerTwo.hostConnected();
    expect(controllerOne.value).toEqual(3);
    expect(controllerTwo.value).toEqual(7);

    quantityOne.value = 4;
    controllerOne.set(5);
    expect(controllerOne.value).toEqual(5);
    expect(quantityOne.value).toEqual(5);
    expect(controllerTwo.value, 'instance 1 never mutates instance 2').toEqual(7);
    expect(quantityTwo.value).toEqual(7);
    expect(litHostTwo.updates).toEqual(1);

    quantityTwo.value = 9;
    controllerTwo.set(11);
    expect(controllerTwo.value).toEqual(11);
    expect(quantityTwo.value).toEqual(11);
    expect(controllerOne.value, 'instance 2 never mutates instance 1').toEqual(5);
    expect(quantityOne.value).toEqual(5);
    const updatesOne = litHostOne.updates;
    quantityTwo.value = 12;
    expect(controllerTwo.value).toEqual(12);
    expect(controllerOne.value).toEqual(5);
    expect(litHostOne.updates, 'instance 1 receives no updates from instance 2').toBe(updatesOne);

    controllerOne.hostDisconnected();
    controllerTwo.hostDisconnected();
  });
});

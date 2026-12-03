/**
 * @openelement/router - navigation driver seam tests (#1561, A18-03 P1).
 *
 * The adapter is the address-bar transport seam between client-router and
 * the platform. A18-03 pilot P1 retired the History-API fallback driver:
 * `window.navigation` is the only transport, and the browser floor is
 * "engines with the Navigation API" (ADR-0188). These tests pin the two
 * contracts the router depends on — commit semantics (the driver awaits the
 * platform's `finished` promise) and the event class that announces
 * browser-driven navigations — plus the hash-mode address translation that
 * moved onto the same driver (fragment-carried routes, non-route fragments
 * left to the browser).
 */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createNavigationAdapter, type NavigationAdapter } from '../src/navigation/adapter.ts';
import { createNavigationApiAdapter } from '../src/navigation/navigation-api.ts';

interface Originals {
  navigation?: PropertyDescriptor | undefined;
  location?: PropertyDescriptor | undefined;
  history?: PropertyDescriptor | undefined;
  add: typeof globalThis.addEventListener;
  remove: typeof globalThis.removeEventListener;
}

function grabOriginals(): Originals {
  return {
    navigation: Object.getOwnPropertyDescriptor(globalThis, 'navigation'),
    location: Object.getOwnPropertyDescriptor(globalThis, 'location'),
    history: Object.getOwnPropertyDescriptor(globalThis, 'history'),
    add: globalThis.addEventListener,
    remove: globalThis.removeEventListener,
  };
}

function restoreOriginals(original: Originals): void {
  for (const key of ['navigation', 'location', 'history'] as const) {
    const descriptor = original[key];
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete (globalThis as Record<string, unknown>)[key];
  }
  globalThis.addEventListener = original.add;
  globalThis.removeEventListener = original.remove;
}

/** A fake `window.navigation` with listener capture and a controllable finished promise. */
function stubNativeNavigation() {
  const navigateCalls: Array<{ url: string; options: Record<string, unknown> }> = [];
  const listeners = new Map<string, Set<EventListener>>();
  let resolveFinished: (() => void) | undefined;
  const fake = {
    navigate: (url: string, options: Record<string, unknown>) => {
      navigateCalls.push({ url, options });
      return {
        finished: new Promise<void>((resolve) => {
          resolveFinished = resolve;
        }),
      };
    },
    addEventListener: (type: string, listener: EventListener) => {
      const set = listeners.get(type) ?? new Set<EventListener>();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, listener: EventListener) => {
      listeners.get(type)?.delete(listener);
    },
  };
  return {
    fake,
    navigateCalls,
    listeners,
    land: () => resolveFinished?.(),
  };
}

function installFakeNavigation(): void {
  const { fake } = stubNativeNavigation();
  Object.defineProperty(globalThis, 'navigation', { configurable: true, value: fake });
}

function installFakeLocation(value: Record<string, unknown>): void {
  Object.defineProperty(globalThis, 'location', { configurable: true, value });
}

function installFakeHistory(): string[] {
  const replaceCalls: string[] = [];
  Object.defineProperty(globalThis, 'history', {
    configurable: true,
    value: {
      replaceState: (_a: unknown, _b: string, url: string) => replaceCalls.push(url),
      pushState: () => {
        throw new Error('the Navigation-API driver never pushes raw history state');
      },
    },
  });
  return replaceCalls;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createNavigationAdapter', () => {
  test('both modes are served by the single Navigation-API driver', () => {
    const original = grabOriginals();
    installFakeNavigation();
    try {
      for (const mode of ['history', 'hash'] as const) {
        const adapter = createNavigationAdapter(mode);
        expect(typeof adapter.navigate).toEqual('function');
        expect(typeof adapter.rewrite).toEqual('function');
        expect(typeof adapter.current).toEqual('function');
        expect(typeof adapter.routePath).toEqual('function');
        expect(typeof adapter.hrefFor).toEqual('function');
        expect(typeof adapter.isRouteNavigation).toEqual('function');
        expect(typeof adapter.onNavigate).toEqual('function');
        // P1 retired the driver union: there is no `kind` discriminator left
        // for the router to branch on (ADR-0188).
        expect('kind' in adapter).toEqual(false);
      }
    } finally {
      restoreOriginals(original);
    }
  });

  test('there is no History-API fallback: without the Navigation API a commit fails loudly', async () => {
    const original = grabOriginals();
    delete (globalThis as Record<string, unknown>).navigation;
    installFakeLocation({
      protocol: 'https:',
      href: 'https://router.test/',
      pathname: '/',
      search: '',
      hash: '',
    });
    try {
      const adapter: NavigationAdapter = createNavigationAdapter('history');
      // The floor is the platform, not a shim: the old driver degraded to the
      // History API here, which A18-03 P1 deleted (ADR-0188).
      await expect(adapter.navigate('/a', { replace: false })).rejects.toThrow();
    } finally {
      restoreOriginals(original);
    }
  });
});

describe('navigation-api driver', () => {
  test('history mode: navigate rides navigation.navigate and resolves on finished', async () => {
    const original = grabOriginals();
    const native = stubNativeNavigation();
    Object.defineProperty(globalThis, 'navigation', { configurable: true, value: native.fake });
    try {
      const adapter: NavigationAdapter = createNavigationApiAdapter('history');
      let landed = false;
      const done = adapter.navigate('/a?b=1', { replace: false, info: { marker: 1 } }).then(() => {
        landed = true;
      });
      // The driver must not resolve before the platform navigation lands.
      await Promise.resolve();
      expect(landed).toEqual(false);
      expect(native.navigateCalls).toEqual([
        { url: '/a?b=1', options: { history: 'push', info: { marker: 1 } } },
      ]);
      native.land();
      await done;
      expect(landed).toEqual(true);
    } finally {
      restoreOriginals(original);
    }
  });

  test('navigate replace option maps to history "replace"', async () => {
    const original = grabOriginals();
    const native = stubNativeNavigation();
    Object.defineProperty(globalThis, 'navigation', { configurable: true, value: native.fake });
    try {
      const adapter = createNavigationApiAdapter('history');
      const done = adapter.navigate('/b', { replace: true });
      expect(native.navigateCalls[0]?.options.history).toEqual('replace');
      native.land();
      await done;
    } finally {
      restoreOriginals(original);
    }
  });

  test('hash mode: navigate rides a fragment navigation on the same driver', async () => {
    const original = grabOriginals();
    const native = stubNativeNavigation();
    Object.defineProperty(globalThis, 'navigation', { configurable: true, value: native.fake });
    installFakeLocation({
      protocol: 'https:',
      href: 'https://router.test/',
      pathname: '/',
      search: '',
      hash: '',
    });
    try {
      const adapter = createNavigationApiAdapter('hash');
      const first = adapter.navigate('/spa/route?q=1', { replace: false });
      expect(native.navigateCalls[0]?.url).toEqual('#/spa/route?q=1');
      native.land();
      await first;
      const second = adapter.navigate('#/already-hashed', { replace: true });
      expect(native.navigateCalls[1]).toEqual({
        url: '#/already-hashed',
        options: { history: 'replace', info: undefined },
      });
      native.land();
      await second;
    } finally {
      restoreOriginals(original);
    }
  });

  test('history mode rewrite is the raw history write that fires the interceptable navigate event', () => {
    const original = grabOriginals();
    const replaceCalls = installFakeHistory();
    try {
      const adapter = createNavigationApiAdapter('history');
      adapter.rewrite('/restored');
      expect(replaceCalls).toEqual(['/restored']);
    } finally {
      restoreOriginals(original);
    }
  });

  test('hash mode rewrite is the raw fragment write the guard-veto restore rides', () => {
    const original = grabOriginals();
    const replaceCalls = installFakeHistory();
    try {
      const adapter = createNavigationApiAdapter('hash');
      adapter.rewrite('/restored');
      expect(replaceCalls).toEqual(['#/restored']);
    } finally {
      restoreOriginals(original);
    }
  });

  test('history mode current reads pathname+search', () => {
    const original = grabOriginals();
    installFakeLocation({ pathname: '/guide/x', search: '?page=2', hash: '#ignore' });
    try {
      expect(createNavigationApiAdapter('history').current()).toEqual('/guide/x?page=2');
    } finally {
      restoreOriginals(original);
    }
  });

  test('hash mode current strips the fragment; an empty fragment reads as the root route', () => {
    const original = grabOriginals();
    installFakeLocation({ pathname: '/', search: '', hash: '#/spa/route' });
    try {
      expect(createNavigationApiAdapter('hash').current()).toEqual('/spa/route');
      installFakeLocation({ pathname: '/', search: '', hash: '' });
      expect(createNavigationApiAdapter('hash').current()).toEqual('/');
    } finally {
      restoreOriginals(original);
    }
  });

  test('routePath translates a browser destination into router space per mode', () => {
    const original = grabOriginals();
    try {
      expect(
        createNavigationApiAdapter('history').routePath(new URL('https://router.test/a?b=1#frag')),
      ).toEqual('/a?b=1');
      expect(
        createNavigationApiAdapter('hash').routePath(new URL('https://router.test/#/spa/a?b=1')),
      ).toEqual('/spa/a?b=1');
      expect(createNavigationApiAdapter('hash').routePath(new URL('https://router.test/'))).toEqual(
        '/',
      );
    } finally {
      restoreOriginals(original);
    }
  });

  test('hrefFor resolves a router path to the absolute browser href the restore marker compares', () => {
    const original = grabOriginals();
    installFakeLocation({
      protocol: 'https:',
      href: 'https://router.test/current',
      pathname: '/current',
      search: '',
      hash: '',
    });
    try {
      expect(createNavigationApiAdapter('history').hrefFor('/restored?q=1')).toEqual(
        'https://router.test/restored?q=1',
      );
    } finally {
      restoreOriginals(original);
    }
    installFakeLocation({
      protocol: 'https:',
      href: 'https://router.test/#/current',
      pathname: '/',
      search: '',
      hash: '#/current',
    });
    try {
      expect(createNavigationApiAdapter('hash').hrefFor('/restored')).toEqual(
        'https://router.test/#/restored',
      );
    } finally {
      restoreOriginals(original);
    }
  });

  test('isRouteNavigation: history always routes; hash routes only same-document fragment paths', () => {
    const original = grabOriginals();
    installFakeLocation({
      protocol: 'https:',
      href: 'https://router.test/',
      origin: 'https://router.test',
      pathname: '/',
      search: '',
      hash: '',
    });
    try {
      const history = createNavigationApiAdapter('history');
      expect(history.isRouteNavigation(new URL('https://router.test/a#section'))).toEqual(true);
      expect(history.isRouteNavigation(new URL('https://router.test/other#/a'))).toEqual(true);
      const hash = createNavigationApiAdapter('hash');
      // Same document: the fragment carries the route (`#/…`) or addresses
      // the root route when empty.
      expect(hash.isRouteNavigation(new URL('https://router.test/#/spa/a'))).toEqual(true);
      expect(hash.isRouteNavigation(new URL('https://router.test/'))).toEqual(true);
      // A non-route fragment is an in-page anchor: it stays browser-owned and
      // never becomes a rematch, guard run or onChange.
      expect(hash.isRouteNavigation(new URL('https://router.test/#section'))).toEqual(false);
      // Destination-document identity (F-1): pathname+search identify the
      // document, so a same-origin link to another document is a real
      // navigation even when its fragment is route-shaped or empty. Without
      // this check `/other` read as the root route and `/other#/a` as `/a`,
      // and the router committed a cross-document link same-document.
      expect(hash.isRouteNavigation(new URL('https://router.test/other'))).toEqual(false);
      expect(hash.isRouteNavigation(new URL('https://router.test/other#/spa/a'))).toEqual(false);
      expect(hash.isRouteNavigation(new URL('https://router.test/?q=1#/spa/a'))).toEqual(false);
      expect(hash.isRouteNavigation(new URL('https://elsewhere.test/#/spa/a'))).toEqual(false);
    } finally {
      restoreOriginals(original);
    }
  });

  test('onNavigate subscribes to navigate events and the disposer unsubscribes', () => {
    const original = grabOriginals();
    const native = stubNativeNavigation();
    Object.defineProperty(globalThis, 'navigation', { configurable: true, value: native.fake });
    try {
      const handler = () => {};
      const unsubscribe = createNavigationApiAdapter('history').onNavigate(handler);
      expect(native.listeners.get('navigate')?.has(handler as EventListener)).toEqual(true);
      unsubscribe();
      expect(native.listeners.get('navigate')?.has(handler as EventListener)).toEqual(false);
    } finally {
      restoreOriginals(original);
    }
  });
});

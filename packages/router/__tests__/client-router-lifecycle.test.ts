// Client-router lifecycle: dispose, params/searchParams snapshots, native navigation
// ownership and unhandled-rejection leaks.

import { expect, test } from 'vitest';
import { assertRejectsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { createRouter } from '../src/internal/router/client-router.ts';
import {
  flushBrowserNavigation,
  installFakeBrowser,
  routes,
  trapUnhandledRejections,
} from './client-router-testlib.ts';

test('client router dispose removes event listeners and double dispose is safe', () => {
  const browser = installFakeBrowser('/');
  try {
    const router = createRouter({ mode: 'history', routes });
    expect(browser.listenerCount(), 'one navigate-event subscription').toEqual(1);
    router.dispose();
    router.dispose();
    expect(browser.listenerCount(), 'dispose unhooks the driver subscription').toEqual(0);
  } finally {
    browser.restore();
  }
});

test('client router params getter returns a copy: mutating it never rewrites canonical match state (M-R6)', () => {
  const browser = installFakeBrowser('/items/42');
  const router = createRouter({
    mode: 'history',
    routes: [{ path: '/items/:id', tagName: 'item-page' }],
  });
  try {
    expect(router.params).toEqual({ id: '42' });
    router.params.id = 'rewritten';
    (router.params as Record<string, string>).injected = 'nope';
    expect(router.params).toEqual({ id: '42' });
    const first = router.params;
    const second = router.params;
    expect(first).not.toBe(second);
    expect(first).toEqual(second);
    // Same copy contract as searchParams: readers can freely mutate the
    // returned object without touching router state.
    const search = router.searchParams;
    search.set('q', 'mutated');
    expect(router.searchParams.get('q')).toBeNull();
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('client router dispose mid-redirect-chain commits nothing and unhooks listeners (#1146-3a/3d)', async () => {
  const trap = trapUnhandledRejections();
  const browser = installFakeBrowser('/');
  let resolveB!: (value: string) => void;
  const guardCalls: string[] = [];
  let changes = 0;
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/', tagName: 'home-page' },
      {
        path: '/a',
        tagName: 'a-page',
        guard: () => {
          guardCalls.push('a');
          return Promise.resolve('/b');
        },
      },
      {
        path: '/b',
        tagName: 'b-page',
        guard: () => {
          guardCalls.push('b');
          return new Promise<string>((resolve) => (resolveB = resolve));
        },
      },
      { path: '/c', tagName: 'c-page' },
    ],
    onChange: () => {
      changes++;
    },
  });
  try {
    const navigation = router.navigate('/a');
    // Hop 1 (/a → /b) resolves; hop 2 (/b's guard) suspends.
    await flushBrowserNavigation();
    expect(guardCalls).toEqual(['a', 'b']);
    // Dispose between hops, then let the stale guard resolve the chain on.
    router.dispose();
    resolveB('/c');
    await navigation;
    await flushBrowserNavigation();
    // No navigation committed: nothing pushed/replaced, router state and the
    // address bar still describe the initial entry, no change notified.
    expect(browser.navigations).toEqual([]);
    expect(browser.historyCalls).toEqual([]);
    expect(browser.path()).toEqual('/');
    expect(router.currentPath).toEqual('/');
    expect(router.currentRoute?.tagName).toEqual('home-page');
    expect(changes).toEqual(0);
    // Listeners were removed: a browser event after dispose runs no guard.
    browser.jumpTo('/a');
    await flushBrowserNavigation();
    expect(guardCalls).toEqual(['a', 'b']);
    expect(router.currentPath).toEqual('/');
    expect(trap.rejections).toEqual([]);
  } finally {
    router.dispose();
    browser.restore();
    trap.restore();
  }
});

test('client router dispose invalidates a pending hash-mode browser guard (#1146-3b/3d)', async () => {
  const trap = trapUnhandledRejections();
  let resolveGuard!: (value: boolean) => void;
  let guardCalls = 0;
  const browser = installFakeBrowser('#/public');
  let changes = 0;
  const router = createRouter({
    mode: 'hash',
    routes: [
      { path: '/public', tagName: 'public-page' },
      {
        path: '/protected',
        tagName: 'protected-page',
        guard: () => {
          guardCalls++;
          return new Promise<boolean>((resolve) => (resolveGuard = resolve));
        },
      },
    ],
    onChange: () => {
      changes++;
    },
  });
  try {
    browser.jumpTo('#/protected');
    await flushBrowserNavigation();
    expect(guardCalls).toEqual(1);
    router.dispose();
    resolveGuard(true);
    await flushBrowserNavigation();
    // The stale guard resolution committed nothing and restored nothing.
    expect(router.currentPath).toEqual('/public');
    expect(router.currentRoute?.tagName).toEqual('public-page');
    expect(browser.navigations).toEqual([]);
    expect(browser.historyCalls).toEqual([]);
    expect(changes).toEqual(0);
    // The navigate-event subscription is gone: further browser navigations
    // run no guard.
    browser.jumpTo('#/protected');
    await flushBrowserNavigation();
    expect(guardCalls).toEqual(1);
    expect(trap.rejections).toEqual([]);
  } finally {
    router.dispose();
    browser.restore();
    trap.restore();
  }
});

// ─── Native navigation ownership: POST / fragment / reload stay browser-owned ───

test('native POST with formData stays browser-owned: no pending, no intercept', () => {
  const nav = installFakeBrowser('/a');
  let pending = 0;
  const router = createRouter({
    mode: 'history',
    routes: [{ path: '/a', tagName: 'a-page' }],
    onPending: () => pending++,
  });
  try {
    const event = nav.makeEvent({
      destination: { url: 'https://router.test/a' },
      formData: new FormData(),
    });
    nav.fire(event);
    expect(event.intercepted).toEqual(false);
    expect(pending).toEqual(0);
    expect(router.currentPath).toEqual('/a');
  } finally {
    router.dispose();
    nav.restore();
  }
});

test('native fragment-only navigation stays browser-owned without cancelling loaders', () => {
  const nav = installFakeBrowser('/a');
  let pending = 0;
  let guards = 0;
  const router = createRouter({
    mode: 'history',
    routes: [{ path: '/a', tagName: 'a-page', guard: () => (guards++, Promise.resolve(true)) }],
    onPending: () => void pending++,
    onChange: () => void pending++,
  });
  try {
    const event = nav.makeEvent({ destination: { url: 'https://router.test/a#section' } });
    nav.fire(event);
    expect(event.intercepted).toEqual(false);
    expect(pending).toEqual(0);
    expect(guards).toEqual(0);
    expect(router.currentPath).toEqual('/a');
  } finally {
    router.dispose();
    nav.restore();
  }
});

test('native reload stays browser-owned', () => {
  const nav = installFakeBrowser('/a');
  let pending = 0;
  const router = createRouter({
    mode: 'history',
    routes: [{ path: '/a', tagName: 'a-page' }],
    onPending: () => pending++,
  });
  try {
    const event = nav.makeEvent({
      destination: { url: 'https://router.test/a' },
      navigationType: 'reload',
    });
    nav.fire(event);
    expect(event.intercepted).toEqual(false);
    expect(pending).toEqual(0);
  } finally {
    router.dispose();
    nav.restore();
  }
});

test('native same-origin GET without formData still intercepts', async () => {
  const nav = installFakeBrowser('/a');
  let pending = 0;
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/a', tagName: 'a-page' },
      { path: '/b', tagName: 'b-page' },
    ],
    onPending: () => pending++,
  });
  try {
    const event = nav.makeEvent({ destination: { url: 'https://router.test/b' } });
    nav.fire(event);
    expect(event.intercepted).toEqual(true);
    // Cancellation fires at the ownership point — inside the intercepted
    // handler after the (here absent) guard resolves — not at event time, so
    // a vetoed traversal cancels nothing (#1343 review).
    expect(pending).toEqual(0);
    await event.runHandler();
    expect(pending).toEqual(1);
    expect(router.currentPath).toEqual('/b');
  } finally {
    router.dispose();
    nav.restore();
  }
});

test('client router never leaks unhandled rejections across dispose and guard-failure storms (#1146-3d)', async () => {
  const trap = trapUnhandledRejections();
  const browser = installFakeBrowser('/public');
  let rejectBrowserGuard!: (err: Error) => void;
  let rejectChainGuard!: (err: Error) => void;
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/public', tagName: 'public-page' },
      {
        path: '/protected',
        tagName: 'protected-page',
        guard: () =>
          new Promise<boolean>((_resolve, reject) => {
            rejectBrowserGuard = reject;
          }),
      },
      { path: '/a', tagName: 'a-page', guard: () => Promise.resolve('/b') },
      {
        path: '/b',
        tagName: 'b-page',
        guard: () =>
          new Promise<string>((_resolve, reject) => {
            rejectChainGuard = reject;
          }),
      },
    ],
  });
  try {
    // A browser-driven guard suspends...
    browser.jumpTo('/protected');
    await flushBrowserNavigation();
    // ...and a programmatic redirect chain suspends on its second hop.
    const navigation = router.navigate('/a');
    await flushBrowserNavigation();
    // Disposing invalidates both; both guards then reject late.
    router.dispose();
    rejectBrowserGuard(new Error('late browser guard failure'));
    rejectChainGuard(new Error('late chain guard failure'));
    // The browser-queue rejection is swallowed post-dispose; the navigate()
    // rejection still surfaces to its caller (handled here), so nothing is
    // left unhandled.
    await assertRejectsIncludes(() => navigation, Error, 'late chain guard failure');
    await flushBrowserNavigation();
    expect(router.currentPath).toEqual('/public');
    expect(browser.navigations).toEqual([]);
    expect(browser.historyCalls).toEqual([]);
    expect(trap.rejections).toEqual([]);
  } finally {
    router.dispose();
    browser.restore();
    trap.restore();
  }
});

test('client router searchParams are per-reader snapshots, never shared mutable state', async () => {
  const browser = installFakeBrowser('/items/1?view=full');
  const router = createRouter({
    mode: 'history',
    routes: [{ path: '/items/:id', tagName: 'item-page' }],
  });
  try {
    expect(router.searchParams.get('view')).toEqual('full');
    // Mutating a returned snapshot cannot reach the router's own state...
    const leaked = router.searchParams;
    leaked.set('view', 'hacked');
    leaked.append('injected', '1');
    expect(router.searchParams.get('view')).toEqual('full');
    expect(router.searchParams.has('injected')).toEqual(false);
    // ...nor the address bar...
    expect(browser.path()).toEqual('/items/1?view=full');
    // ...nor the snapshots of subsequent navigations.
    await router.navigate('/items/2?view=mini');
    expect(router.searchParams.get('view')).toEqual('mini');
    expect(router.searchParams.has('injected')).toEqual(false);
  } finally {
    router.dispose();
    browser.restore();
  }
});

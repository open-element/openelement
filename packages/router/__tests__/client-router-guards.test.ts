// Client-router guards: redirect limits, pending-guard disposal, throwing guards and
// guard-vetoed navigations that must never cancel pending execution.

import { expect, test } from 'vitest';
import { assertRejectsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { createRouter, type RouteConfig } from '../src/internal/router/client-router.ts';
import {
  flushBrowserNavigation,
  installFakeBrowser,
  trapUnhandledRejections,
} from './client-router-testlib.ts';

test('client router guard redirect limit rejects redirect loops', async () => {
  const loop: RouteConfig[] = [
    {
      path: '/loop',
      tagName: 'loop-page',
      guard: () => Promise.resolve('/loop'),
    },
  ];
  const browser = installFakeBrowser('/');
  const router = createRouter({ mode: 'history', routes: loop });
  try {
    await assertRejectsIncludes(() => router.navigate('/loop'), Error, 'redirect limit');
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('client router dispose invalidates a pending programmatic guard', async () => {
  let resolveGuard!: (value: boolean) => void;
  const guard = new Promise<boolean>((resolve) => (resolveGuard = resolve));
  const browser = installFakeBrowser('/public');
  let changes = 0;
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/public', tagName: 'public-page' },
      { path: '/protected', tagName: 'protected-page', guard: () => guard },
    ],
    onChange: () => {
      changes++;
    },
  });
  try {
    const navigation = router.navigate('/protected');
    router.dispose();
    resolveGuard(true);
    await navigation;
    expect(browser.navigations, 'a superseded commit never reaches the address bar').toEqual([]);
    expect(browser.historyCalls).toEqual([]);
    expect(browser.path()).toEqual('/public');
    expect(changes).toEqual(0);
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('client router dispose invalidates a pending browser guard', async () => {
  let resolveGuard!: (value: boolean) => void;
  const guard = new Promise<boolean>((resolve) => (resolveGuard = resolve));
  const browser = installFakeBrowser('/public');
  let changes = 0;
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/public', tagName: 'public-page' },
      { path: '/protected', tagName: 'protected-page', guard: () => guard },
    ],
    onChange: () => {
      changes++;
    },
  });
  try {
    browser.jumpTo('/protected');
    await flushBrowserNavigation();
    router.dispose();
    resolveGuard(true);
    await flushBrowserNavigation();
    expect(router.currentPath).toEqual('/public');
    expect(router.currentRoute?.tagName).toEqual('public-page');
    expect(browser.navigations).toEqual([]);
    expect(browser.historyCalls).toEqual([]);
    expect(changes).toEqual(0);
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('a browser-driven guard redirect does not override a newer programmatic navigation (#1063)', async () => {
  const browser = installFakeBrowser('/public');
  let releaseGuard!: () => void;
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/public', tagName: 'public-page' },
      {
        path: '/protected',
        tagName: 'protected-page',
        guard: () =>
          new Promise<string>((resolve) => {
            releaseGuard = () => resolve('/login');
          }),
      },
      { path: '/login', tagName: 'login-page' },
      { path: '/x', tagName: 'x-page' },
    ],
  });
  try {
    // The browser itself lands on the guarded route; its guard suspends.
    browser.jumpTo('/protected');
    await flushBrowserNavigation();
    // A programmatic navigation commits while the guard is still pending.
    await router.navigate('/x');
    expect(router.currentPath).toEqual('/x');
    // The stale guard resolves with a redirect afterwards: it must not
    // replaceState over the newer navigation.
    releaseGuard();
    await flushBrowserNavigation();
    expect(router.currentPath).toEqual('/x');
    expect(router.currentRoute?.tagName).toEqual('x-page');
    expect(browser.path()).toEqual('/x');
    expect(browser.navigations.map((entry) => entry.url)).toEqual(['/x']);
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('a browser-driven guard redirect does not override a newer programmatic navigation while the redirect target guard is pending', async () => {
  const browser = installFakeBrowser('/public');
  let releaseGuard!: () => void;
  let releaseRedirectGuard!: () => void;
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/public', tagName: 'public-page' },
      {
        path: '/protected',
        tagName: 'protected-page',
        guard: () =>
          new Promise<string>((resolve) => {
            releaseGuard = () => resolve('/login');
          }),
      },
      {
        path: '/login',
        tagName: 'login-page',
        guard: () =>
          new Promise<boolean>((resolve) => {
            releaseRedirectGuard = () => resolve(true);
          }),
      },
      { path: '/x', tagName: 'x-page' },
    ],
  });
  try {
    // The browser itself lands on the guarded route; its guard suspends.
    browser.jumpTo('/protected');
    await flushBrowserNavigation();
    // The guard redirects, and the redirect target's own guard suspends.
    releaseGuard();
    await flushBrowserNavigation();
    // A programmatic navigation commits while the nested guard is pending.
    await router.navigate('/x');
    expect(router.currentPath).toEqual('/x');
    // The stale nested guard resolves afterwards: it must not replaceState
    // over the newer navigation's history entry.
    releaseRedirectGuard();
    await flushBrowserNavigation();
    expect(router.currentPath).toEqual('/x');
    expect(router.currentRoute?.tagName).toEqual('x-page');
    expect(browser.path()).toEqual('/x');
    expect(browser.navigations.map((entry) => entry.url)).toEqual(['/x']);
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('client router navigate rejects on a synchronously-throwing guard without corrupting state (#1146-3c/3d)', async () => {
  const trap = trapUnhandledRejections();
  const browser = installFakeBrowser('/');
  let changes = 0;
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/', tagName: 'home-page' },
      {
        path: '/boom',
        tagName: 'boom-page',
        guard: () => {
          throw new Error('guard boom');
        },
      },
      { path: '/ok', tagName: 'ok-page' },
    ],
    onChange: () => {
      changes++;
    },
  });
  try {
    // Contract: a sync-throwing guard surfaces as a rejection of the
    // navigate() promise (same as an async rejection), before any commit.
    await assertRejectsIncludes(() => router.navigate('/boom'), Error, 'guard boom');
    expect(browser.navigations).toEqual([]);
    expect(router.currentPath).toEqual('/');
    expect(router.currentRoute?.tagName).toEqual('home-page');
    expect(changes).toEqual(0);
    // The router is not corrupted: a later navigation still commits.
    await router.navigate('/ok');
    expect(router.currentPath).toEqual('/ok');
    expect(router.currentRoute?.tagName).toEqual('ok-page');
    expect(changes).toEqual(1);
    expect(trap.rejections).toEqual([]);
  } finally {
    router.dispose();
    browser.restore();
    trap.restore();
  }
});

test('a synchronously-throwing guard fails the intercepted browser navigation without wedging the router (#1146-3c/3d)', async () => {
  const trap = trapUnhandledRejections();
  const browser = installFakeBrowser('/public');
  const events: string[] = [];
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/public', tagName: 'public-page' },
      {
        path: '/boom',
        tagName: 'boom-page',
        guard: () => {
          events.push('guard');
          throw new Error('guard boom');
        },
      },
      { path: '/ok', tagName: 'ok-page' },
    ],
    onChange: () => {
      events.push('change');
    },
  });
  try {
    browser.jumpTo('/boom');
    await flushBrowserNavigation();
    // The guard crashed the intercept handler: the platform reports the
    // navigation as failed (navigateerror) instead of committing. The router
    // deliberately does not converge its state to the address bar — that
    // fail-open catch belonged to the retired History-API queue.
    expect(events).toEqual(['guard']);
    expect(router.currentPath).toEqual('/public');
    expect(router.currentRoute?.tagName).toEqual('public-page');
    expect(browser.navigations).toEqual([]);
    // The router is not wedged: a later browser navigation still processes.
    browser.jumpTo('/ok');
    await flushBrowserNavigation();
    expect(events).toEqual(['guard', 'change']);
    expect(router.currentPath).toEqual('/ok');
    expect(router.currentRoute?.tagName).toEqual('ok-page');
    expect(trap.rejections).toEqual([]);
  } finally {
    router.dispose();
    browser.restore();
    trap.restore();
  }
});

// #1343 review (P2): a guard-vetoed navigation never owned intent, so it must
// leave pending execution (the current route's in-flight render) untouched.
// Cancellation is retained exactly when a navigation takes ownership.

test('guard-vetoed programmatic navigation never cancels pending execution (#1343 review)', async () => {
  const browser = installFakeBrowser('/current');
  let pending = 0;
  let changes = 0;
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/current', tagName: 'current-page' },
      { path: '/blocked', tagName: 'blocked-page', guard: () => Promise.resolve(false) },
      { path: '/allowed', tagName: 'allowed-page' },
    ],
    onPending: () => {
      pending++;
    },
    onChange: () => {
      changes++;
    },
  });
  try {
    await router.navigate('/blocked');
    expect(pending, 'a vetoed navigation must not invalidate pending execution').toEqual(0);
    expect(changes).toEqual(0);
    expect(router.currentPath).toEqual('/current');
    await router.navigate('/allowed');
    expect(pending, 'an ownership-taking navigation cancels pending execution once').toEqual(1);
    expect(changes).toEqual(1);
    expect(router.currentPath).toEqual('/allowed');
    await router.replace('/blocked');
    expect(pending, 'a vetoed replace cancels nothing').toEqual(1);
    expect(router.currentPath).toEqual('/allowed');
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('guard-vetoed browser-driven navigation never cancels pending execution (#1343 review)', async () => {
  const browser = installFakeBrowser('/public');
  let pending = 0;
  const events: string[] = [];
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/public', tagName: 'public-page' },
      { path: '/protected', tagName: 'protected-page', guard: () => Promise.resolve(false) },
      { path: '/open', tagName: 'open-page' },
    ],
    onPending: () => {
      pending++;
      events.push('pending');
    },
    onChange: () => {
      events.push('change');
    },
  });
  try {
    // The browser itself moved onto the guarded URL; the veto restores the
    // previous entry without cancelling the current route's pending render.
    browser.jumpTo('/protected');
    await flushBrowserNavigation();
    expect(events).toEqual([]);
    expect(pending).toEqual(0);
    expect(router.currentPath).toEqual('/public');
    expect(browser.path()).toEqual('/public');
    // An allowed traversal still cancels pending execution exactly once.
    browser.jumpTo('/open');
    await flushBrowserNavigation();
    expect(events).toEqual(['pending', 'change']);
    expect(router.currentPath).toEqual('/open');
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('guard-vetoed native traverse never cancels pending execution (#1343 review)', async () => {
  const nav = installFakeBrowser('/a');
  let pending = 0;
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/a', tagName: 'a-page' },
      { path: '/blocked', tagName: 'blocked-page', guard: () => Promise.resolve(false) },
    ],
    onPending: () => pending++,
  });
  try {
    const event = nav.makeEvent({ destination: { url: 'https://router.test/blocked' } });
    nav.fire(event);
    expect(event.intercepted).toEqual(true);
    await event.runHandler();
    expect(pending, 'a vetoed native traverse must not invalidate pending execution').toEqual(0);
    expect(router.currentPath).toEqual('/a');
  } finally {
    router.dispose();
    nav.restore();
  }
});

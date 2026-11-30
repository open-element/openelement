// Client-router Navigation API and View Transitions: traversal supersession, the
// veto-restore interception and the render step inside startViewTransition.

import { expect, test } from 'vitest';
import { createRouter } from '../src/internal/router/client-router.ts';
import {
  flushBrowserNavigation,
  installFakeBrowser,
  installFakeDocument,
  restoreDocument,
  routes,
} from './client-router-testlib.ts';

// ─── Navigation state machine interactions (#1385) ─────────────────
//
// The extraction moved ticket ownership, landing dedup and the guard-veto
// restore marker into one machine (navigation-state.ts). Its own transitions
// are pinned in navigation-state.test.ts; the cases below pin the
// *interactions* across the router's navigation flows — the pairing that
// motivated the extraction.

test('Navigation API: an aborted traversal is superseded and never commits (#1385)', async () => {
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
    const controller = new AbortController();
    const event = nav.makeEvent({
      destination: { url: 'https://router.test/b' },
      signal: controller.signal,
    });
    nav.fire(event);
    expect(event.intercepted).toEqual(true);
    // The browser aborts the traversal (a newer navigation took over) before
    // the intercept handler runs: the ticket is retired, so the handler is a
    // no-op — no rematch, no notify, and no pending cancellation.
    controller.abort();
    await event.runHandler();
    expect(pending, 'an aborted traversal must not cancel pending execution').toEqual(0);
    expect(router.currentPath, 'an aborted traversal must not rematch').toEqual('/a');
    // The router still works: a later native traverse commits normally.
    const next = nav.makeEvent({ destination: { url: 'https://router.test/b' } });
    nav.fire(next);
    await next.runHandler();
    expect(pending).toEqual(1);
    expect(router.currentPath).toEqual('/b');
  } finally {
    router.dispose();
    nav.restore();
  }
});

test('Navigation API: a guard-vetoed traverse leaves the queued newer navigation owning intent (#1385)', async () => {
  const nav = installFakeBrowser('/a');
  let pending = 0;
  let guards = 0;
  let releaseGuard!: () => void;
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/a', tagName: 'a-page' },
      {
        path: '/blocked',
        tagName: 'blocked-page',
        guard: () => {
          guards++;
          return new Promise<boolean>((resolve) => (releaseGuard = () => resolve(false)));
        },
      },
      { path: '/open', tagName: 'open-page' },
    ],
    onPending: () => pending++,
  });
  try {
    const blocked = nav.makeEvent({ destination: { url: 'https://router.test/blocked' } });
    nav.fire(blocked);
    expect(blocked.intercepted).toEqual(true);
    // The traversal suspends in its guard (the pending render must survive),
    // and a newer traversal takes over while it is suspended.
    const blockedRun = blocked.runHandler();
    await flushBrowserNavigation();
    expect(guards, 'the first traversal reached its guard').toEqual(1);
    const open = nav.makeEvent({ destination: { url: 'https://router.test/open' } });
    nav.fire(open);
    // The stale traversal now resolves with a veto: it owns no intent, so it
    // must not rematch, notify, restore or cancel pending execution.
    releaseGuard();
    await blockedRun;
    expect(pending, 'a vetoed traversal owns no intent').toEqual(0);
    expect(router.currentPath).toEqual('/a');
    // The newer traversal still commits and cancels pending execution once.
    await open.runHandler();
    expect(pending).toEqual(1);
    expect(router.currentPath).toEqual('/open');
  } finally {
    router.dispose();
    nav.restore();
  }
});

test("Navigation API: the router's own restore is intercepted without rematch or notify (#1036, #1385)", async () => {
  const nav = installFakeBrowser('/a');
  let changes = 0;
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/a', tagName: 'a-page' },
      { path: '/blocked', tagName: 'blocked-page', guard: () => Promise.resolve(false) },
      { path: '/b', tagName: 'b-page' },
    ],
    onChange: () => {
      changes++;
    },
  });
  try {
    // A browser-driven traverse onto a vetoed route restores the entry the
    // user came from via a marked replaceState.
    const traverse = nav.makeEvent({ destination: { url: 'https://router.test/blocked' } });
    nav.fire(traverse);
    await traverse.runHandler();
    expect(nav.historyCalls, 'the veto rewrote the landed entry instead of pushing').toEqual([
      { method: 'replaceState', url: '/a' },
    ]);
    const restoreEvent = nav.announced.at(-1);
    expect(restoreEvent, 'the restore write announced itself as a navigate event').toEqual({
      url: 'https://router.test/a',
      navigationType: 'replace',
      info: undefined,
      intercepted: true,
    });
    expect(changes, 'the restore is not a change').toEqual(0);
    expect(router.currentPath).toEqual('/a');

    // A later genuine traversal is NOT swallowed by a stale marker: the
    // one-shot marker is gone, so the router runs it as a normal traverse.
    const genuine = nav.makeEvent({ destination: { url: 'https://router.test/b' } });
    nav.fire(genuine);
    expect(genuine.intercepted).toEqual(true);
    await genuine.runHandler();
    expect(router.currentPath).toEqual('/b');
    expect(changes, 'a genuine traversal after the restore still commits').toEqual(1);
  } finally {
    router.dispose();
    nav.restore();
  }
});

test('Navigation API: a programmatic navigation superseded mid-guard never reaches the address bar (#1385)', async () => {
  const nav = installFakeBrowser('/a');
  let pending = 0;
  let releaseSlowGuard!: () => void;
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/a', tagName: 'a-page' },
      {
        path: '/slow',
        tagName: 'slow-page',
        guard: () => new Promise<boolean>((resolve) => (releaseSlowGuard = () => resolve(true))),
      },
      { path: '/fast', tagName: 'fast-page' },
    ],
    onPending: () => pending++,
  });
  try {
    // The first navigation suspends in its guard; the second supersedes it
    // before the guard resolves.
    const slow = router.navigate('/slow');
    await flushBrowserNavigation();
    const fast = router.navigate('/fast');
    releaseSlowGuard();
    await Promise.all([slow, fast]);
    expect(
      nav.navigations.map((entry) => entry.url),
      'only the newest navigation issues a navigate() call',
    ).toEqual(['/fast']);
    // The winner's own navigate event (announced by navigate() itself) is the
    // ownership point: it cancels pending execution once and rematches.
    expect(pending).toEqual(1);
    expect(router.currentPath).toEqual('/fast');
  } finally {
    router.dispose();
    nav.restore();
  }
});

test('View Transitions: the render step of a navigation runs inside startViewTransition', async () => {
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const stub = installFakeDocument();
  const browser = installFakeBrowser('/');
  let onChangeRuns = 0;
  try {
    const router = createRouter({
      mode: 'history',
      routes,
      viewTransitions: true,
      onChange: () => {
        onChangeRuns++;
      },
    });
    try {
      await router.navigate('/items/9');
      // The transition is captured; the DOM update is deferred into its
      // callback — that callback is where the user's ::view-transition-*
      // CSS gets an old/new state pair to animate.
      expect(stub.transitions.length).toEqual(1);
      expect(onChangeRuns).toEqual(0);
      await stub.run();
      expect(onChangeRuns).toEqual(1);
    } finally {
      router.dispose();
    }
  } finally {
    restoreDocument(documentDescriptor);
    browser.restore();
  }
});

test('View Transitions: without the platform API the DOM update runs directly', async () => {
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  restoreDocument(undefined);
  const browser = installFakeBrowser('/');
  let onChangeRuns = 0;
  try {
    const router = createRouter({
      mode: 'history',
      routes,
      onChange: () => {
        onChangeRuns++;
      },
    });
    try {
      await router.navigate('/items/9');
      expect(onChangeRuns).toEqual(1);
    } finally {
      router.dispose();
    }
  } finally {
    restoreDocument(documentDescriptor);
    browser.restore();
  }
});

test('View Transitions: default off — the platform offer alone wraps nothing', async () => {
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const stub = installFakeDocument();
  const browser = installFakeBrowser('/');
  let onChangeRuns = 0;
  try {
    const router = createRouter({
      mode: 'history',
      routes,
      onChange: () => {
        onChangeRuns++;
      },
    });
    try {
      await router.navigate('/items/9');
      // No opt-in, no transition — even though the platform offers one.
      expect(stub.transitions.length).toEqual(0);
      expect(onChangeRuns).toEqual(1);
    } finally {
      router.dispose();
    }
  } finally {
    restoreDocument(documentDescriptor);
    browser.restore();
  }
});

test('View Transitions: a rejected update logs through the same error channel', async () => {
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalError = console.error;
  const updateFailure = new Error('update failed');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      startViewTransition: (callback: () => unknown) => {
        void callback();
        return { updateCallbackDone: Promise.reject(updateFailure) };
      },
    },
  });
  const browser = installFakeBrowser('/');
  const errors: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    errors.push(args);
  };
  try {
    const router = createRouter({
      mode: 'history',
      routes,
      viewTransitions: true,
      onChange: () => {},
    });
    try {
      await router.navigate('/items/9');
      // Let the rejected updateCallbackDone settle through its catch.
      await Promise.resolve();
      await Promise.resolve();
      expect(
        errors.some((args) => args[0] === '[router]' && args[1] === 'onChange failed:'),
        'the view-transition failure lands in the router error channel',
      ).toEqual(true);
    } finally {
      router.dispose();
    }
  } finally {
    console.error = originalError;
    restoreDocument(documentDescriptor);
    browser.restore();
  }
});

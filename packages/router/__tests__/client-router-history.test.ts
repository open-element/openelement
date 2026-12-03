// Client-router history: browser-driven navigations, hash mode, latest-wins
// ownership and the guard-veto history trap.

import { expect, test } from 'vitest';
import { createRouter } from '../src/internal/router/client-router.ts';
import { flushBrowserNavigation, installFakeBrowser } from './client-router-testlib.ts';

test('stream frames retire only after a guarded router navigation owns intent', async () => {
  const browser = installFakeBrowser('/public');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let cancellations = 0;
  const control = {
    token: 'request-1',
    pending: true,
    cancel() {
      cancellations++;
      control.pending = false;
    },
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { [Symbol.for('openelement.stream-control.v1')]: control },
  });
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/public', tagName: 'public-page' },
      { path: '/blocked', tagName: 'blocked-page', guard: () => Promise.resolve(false) },
      { path: '/next', tagName: 'next-page', guard: () => Promise.resolve(true) },
    ],
  });
  try {
    await router.navigate('/blocked');
    expect(cancellations).toEqual(0);
    expect(browser.path()).toEqual('/public');
    await router.navigate('/next');
    expect(cancellations).toEqual(1);
    expect(browser.path()).toEqual('/next');
    await router.replace('/public');
    expect(cancellations, 'retirement is one-shot').toEqual(1);
  } finally {
    router.dispose();
    browser.restore();
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete (globalThis as Record<string, unknown>).document;
  }
});

test('a browser-driven navigation runs the guard and restores the previous entry when blocked', async () => {
  const browser = installFakeBrowser('/public');
  const events: string[] = [];
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/public', tagName: 'public-page' },
      {
        path: '/protected',
        tagName: 'protected-page',
        guard: () => {
          events.push('guard');
          return Promise.resolve(false);
        },
      },
    ],
    onChange: () => {
      events.push('change');
    },
  });
  try {
    // The browser itself moved the history pointer onto /protected.
    browser.jumpTo('/protected');
    await flushBrowserNavigation();
    // The guard ran, rejected the navigation, and the previous entry was
    // restored without notifying a change that never committed.
    expect(events).toEqual(['guard']);
    expect(router.currentPath).toEqual('/public');
    expect(browser.path()).toEqual('/public');
    expect(browser.historyCalls, 'the veto rewrote the landed entry instead of pushing').toEqual([
      { method: 'replaceState', url: '/public' },
    ]);
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('a browser-driven navigation commits the landed route when the guard allows it', async () => {
  const browser = installFakeBrowser('/public');
  const events: string[] = [];
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/public', tagName: 'public-page' },
      {
        path: '/protected',
        tagName: 'protected-page',
        guard: () => {
          events.push('guard');
          return Promise.resolve(true);
        },
      },
    ],
    onChange: () => {
      events.push('change');
    },
  });
  try {
    browser.jumpTo('/protected');
    await flushBrowserNavigation();
    expect(events).toEqual(['guard', 'change']);
    expect(router.currentPath).toEqual('/protected');
    expect(router.currentRoute?.tagName).toEqual('protected-page');
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('a browser-driven navigation follows a guard redirect with replace semantics', async () => {
  const browser = installFakeBrowser('/public');
  const events: string[] = [];
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/public', tagName: 'public-page' },
      { path: '/protected', tagName: 'protected-page', guard: () => Promise.resolve('/login') },
      { path: '/login', tagName: 'login-page' },
    ],
    onChange: () => {
      events.push('change');
    },
  });
  try {
    browser.jumpTo('/protected');
    await flushBrowserNavigation();
    expect(events).toEqual(['change']);
    expect(router.currentPath).toEqual('/login');
    expect(router.currentRoute?.tagName).toEqual('login-page');
    expect(browser.path()).toEqual('/login');
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('a browser-driven navigation follows a multi-hop guard redirect chain', async () => {
  const browser = installFakeBrowser('/public');
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/public', tagName: 'public-page' },
      { path: '/old', tagName: 'old-page', guard: () => Promise.resolve('/newer') },
      { path: '/newer', tagName: 'newer-page', guard: () => Promise.resolve('/newest') },
      { path: '/newest', tagName: 'newest-page' },
    ],
  });
  try {
    browser.jumpTo('/old');
    await flushBrowserNavigation();
    expect(router.currentPath).toEqual('/newest');
    expect(router.currentRoute?.tagName).toEqual('newest-page');
    expect(browser.path()).toEqual('/newest');
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('a browser-driven navigation restores the source entry when a guard redirect target is blocked', async () => {
  const browser = installFakeBrowser('/public');
  const events: string[] = [];
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/public', tagName: 'public-page' },
      { path: '/old', tagName: 'old-page', guard: () => Promise.resolve('/protected') },
      {
        path: '/protected',
        tagName: 'protected-page',
        guard: () => {
          events.push('guard');
          return Promise.resolve(false);
        },
      },
    ],
    onChange: () => {
      events.push('change');
    },
  });
  try {
    browser.jumpTo('/old');
    await flushBrowserNavigation();
    // The redirect target's guard blocked, so the entry the user came from
    // was restored and no change was notified.
    expect(events).toEqual(['guard']);
    expect(router.currentPath).toEqual('/public');
    expect(router.currentRoute?.tagName).toEqual('public-page');
    expect(browser.path()).toEqual('/public');
    expect(browser.historyCalls, 'the veto rewrote the landed entry instead of pushing').toEqual([
      { method: 'replaceState', url: '/public' },
    ]);
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('a burst of browser-driven navigate events landing on the same URL is deduped', async () => {
  // Hash mode: every fragment-carried route event is a route navigation, so a
  // duplicate landing reaches the navigation state machine's dedup key (a
  // history-mode duplicate is already filtered by the fragment-only rule).
  const browser = installFakeBrowser('#/public');
  const events: string[] = [];
  const router = createRouter({
    mode: 'hash',
    routes: [
      { path: '/public', tagName: 'public-page' },
      {
        path: '/protected',
        tagName: 'protected-page',
        guard: () => {
          events.push('guard');
          return Promise.resolve(true);
        },
      },
    ],
    onChange: () => {
      events.push('change');
    },
  });
  try {
    browser.jumpTo('#/protected');
    await flushBrowserNavigation();
    // A second browser-driven event landing on the same URL is deduped: the
    // guard and onChange do not run twice for one navigation.
    browser.jumpTo('#/protected');
    await flushBrowserNavigation();
    expect(events).toEqual(['guard', 'change']);
    expect(router.currentPath).toEqual('/protected');
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('hash mode runs the guard and restores the previous hash entry when blocked', async () => {
  const browser = installFakeBrowser('#/public');
  const events: string[] = [];
  const router = createRouter({
    mode: 'hash',
    routes: [
      { path: '/public', tagName: 'public-page' },
      {
        path: '/protected',
        tagName: 'protected-page',
        guard: () => {
          events.push('guard');
          return Promise.resolve(false);
        },
      },
    ],
    onChange: () => {
      events.push('change');
    },
  });
  try {
    browser.jumpTo('#/protected');
    await flushBrowserNavigation();
    expect(events).toEqual(['guard']);
    expect(router.currentPath).toEqual('/public');
    expect(browser.path()).toEqual('/public');
    expect(browser.historyCalls, 'the veto rewrote the landed entry instead of pushing').toEqual([
      { method: 'replaceState', url: '#/public' },
    ]);
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('hash mode: a same-origin link to another document is a real navigation, not a route commit', async () => {
  // Round 7 finding F-1: hash-mode classification requires destination-
  // document identity (pathname+search), so `/other` and `/other#/a` are
  // real document navigations. The current document's router must not
  // intercept them, run a guard or fire onChange: the destination document
  // owns its own route.
  for (const destination of ['/other', '/other#/a']) {
    const browser = installFakeBrowser('#/public');
    const events: string[] = [];
    const router = createRouter({
      mode: 'hash',
      routes: [
        { path: '/public', tagName: 'public-page' },
        {
          path: '/a',
          tagName: 'a-page',
          guard: () => {
            events.push('guard');
            return Promise.resolve(true);
          },
        },
      ],
      onChange: () => {
        events.push('change');
      },
    });
    try {
      const event = browser.jumpTo(destination);
      await flushBrowserNavigation();
      expect(event.intercepted, destination).toEqual(false);
      expect(events, destination).toEqual([]);
      expect(router.currentPath, destination).toEqual('/public');
      // The cross-document navigation landed in the browser: the fake commits
      // the destination entry exactly as a real document load would.
      expect(browser.path(), destination).toEqual('/other');
    } finally {
      router.dispose();
      browser.restore();
    }
  }
});

test('hash mode: a same-document fragment route is still intercepted', async () => {
  // Contrast row for F-1: the destination-document check must not weaken
  // same-document route commits — a fragment-carried route in THIS document
  // is intercepted and runs its guard.
  const browser = installFakeBrowser('#/public');
  const events: string[] = [];
  const router = createRouter({
    mode: 'hash',
    routes: [
      { path: '/public', tagName: 'public-page' },
      {
        path: '/a',
        tagName: 'a-page',
        guard: () => {
          events.push('guard');
          return Promise.resolve(true);
        },
      },
    ],
    onChange: () => {
      events.push('change');
    },
  });
  try {
    const event = browser.jumpTo('#/a');
    await flushBrowserNavigation();
    expect(event.intercepted).toEqual(true);
    expect(events).toEqual(['guard', 'change']);
    expect(router.currentPath).toEqual('/a');
    expect(browser.path()).toEqual('/a');
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('hash mode: a native unmatched route commits null router state and notifies', async () => {
  const browser = installFakeBrowser('#/public');
  let changes = 0;
  const router = createRouter({
    mode: 'hash',
    routes: [{ path: '/public', tagName: 'public-page' }],
    onChange: () => {
      changes++;
    },
  });
  try {
    const event = browser.jumpTo('#/missing');
    await flushBrowserNavigation();
    expect(event.intercepted).toEqual(true);
    expect(router.currentPath).toEqual('/missing');
    expect(router.currentRoute).toEqual(null);
    expect(changes).toEqual(1);
    expect(browser.path()).toEqual('/missing');
  } finally {
    router.dispose();
    browser.restore();
  }
});

test.each(['https://router.test/nested/index', 'file:///C:/nested/index.html'])(
  'hash mode keeps an invalid authority-shaped fragment in path space (%s)',
  async (documentUrl) => {
    const browser = installFakeBrowser(`${documentUrl}#//[`);
    const changes: string[] = [];
    const router = createRouter({
      mode: 'hash',
      routes: [{ path: '/public', tagName: 'public-page' }],
      onChange: () => {
        changes.push(router.currentPath);
      },
    });
    try {
      expect(router.currentPath).toEqual('//[');
      expect(router.currentRoute).toBeNull();
      expect(changes).toEqual([]);

      browser.jumpTo(`${documentUrl}#/public`);
      await flushBrowserNavigation();
      expect(router.currentRoute?.tagName).toEqual('public-page');
      const event = browser.jumpTo(`${documentUrl}#//[`);
      await flushBrowserNavigation();

      expect(event.intercepted).toBe(true);
      expect(router.currentPath).toEqual('//[');
      expect(router.currentRoute).toBeNull();
      expect(changes).toEqual(['/public', '//[']);
    } finally {
      router.dispose();
      browser.restore();
    }
  },
);

test('hash mode: a programmatic unmatched route commits null router state and notifies', async () => {
  const browser = installFakeBrowser('#/public');
  let changes = 0;
  const router = createRouter({
    mode: 'hash',
    routes: [{ path: '/public', tagName: 'public-page' }],
    onChange: () => {
      changes++;
    },
  });
  try {
    await router.navigate('/also-missing');
    expect(browser.announced.at(-1)?.intercepted).toEqual(true);
    expect(router.currentPath).toEqual('/also-missing');
    expect(router.currentRoute).toEqual(null);
    expect(changes).toEqual(1);
    expect(browser.path()).toEqual('/also-missing');
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('programmatic navigations are latest-wins: a slow stale guard cannot roll back a newer navigation (#1023)', async () => {
  const browser = installFakeBrowser('/start');
  let releaseGuard!: () => void;
  const events: string[] = [];
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/start', tagName: 'start-page' },
      {
        path: '/guarded',
        tagName: 'guarded-page',
        guard: () =>
          new Promise<boolean>((resolve) => {
            releaseGuard = () => resolve(true);
          }),
      },
      { path: '/newer', tagName: 'newer-page' },
    ],
    onChange: () => {
      events.push('change');
    },
  });
  try {
    // First navigation suspends in its async guard.
    const stale = router.navigate('/guarded');
    // A newer navigation commits while the first guard is still pending.
    await router.navigate('/newer');
    expect(router.currentPath).toEqual('/newer');
    // The stale guard resolves afterwards: it must not push state or rematch.
    releaseGuard();
    await stale;
    expect(router.currentPath).toEqual('/newer');
    expect(browser.path()).toEqual('/newer');
    expect(browser.navigations.map((entry) => entry.url)).toEqual(['/newer']);
    expect(events).toEqual(['change']);
  } finally {
    router.dispose();
    browser.restore();
  }
});

// ─── Guard-veto history trap (#1036) ───

test('a browser back veto does not trap earlier history entries (#1036)', async () => {
  // /a ← /guarded ← /b: the user backs onto the vetoed /guarded entry.
  const browser = installFakeBrowser('/b', ['/a', '/guarded']);
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/a', tagName: 'a-page' },
      { path: '/guarded', tagName: 'guarded-page', guard: () => Promise.resolve(false) },
      { path: '/b', tagName: 'b-page' },
    ],
  });
  try {
    browser.back();
    await flushBrowserNavigation();
    // Vetoed: the router and the address bar stay on /b.
    expect(router.currentPath).toEqual('/b');
    expect(browser.path()).toEqual('/b');
    // The vetoed entry must not sit under the restored one forever: with
    // push-restore the next back re-landed on /guarded and bounced again,
    // leaving /a unreachable; replace-restore rewrites the vetoed entry, so
    // the next back reaches /a.
    browser.back();
    await flushBrowserNavigation();
    expect(router.currentPath).toEqual('/a');
    expect(browser.path()).toEqual('/a');
  } finally {
    router.dispose();
    browser.restore();
  }
});

test('back onto a veto-restored entry after a programmatic navigation re-syncs the router', async () => {
  // /a ← /guarded ← /b: the user backs onto the vetoed /guarded entry, a
  // programmatic navigation commits, then the user backs onto the /b entry
  // the veto restore rewrote.
  const browser = installFakeBrowser('/b', ['/a', '/guarded']);
  const router = createRouter({
    mode: 'history',
    routes: [
      { path: '/a', tagName: 'a-page' },
      { path: '/guarded', tagName: 'guarded-page', guard: () => Promise.resolve(false) },
      { path: '/b', tagName: 'b-page' },
      { path: '/x', tagName: 'x-page' },
    ],
  });
  try {
    browser.back();
    await flushBrowserNavigation();
    // Vetoed: the router and the address bar stay on /b.
    expect(router.currentPath).toEqual('/b');
    expect(browser.path()).toEqual('/b');
    // A programmatic navigation commits through navigation.navigate().
    await router.navigate('/x');
    expect(router.currentPath).toEqual('/x');
    // A genuine back lands on the restored /b entry: the dedup key left
    // over from the veto restore must not swallow it, or the address bar
    // (/b) and the router (/x) diverge.
    browser.back();
    await flushBrowserNavigation();
    expect(router.currentPath).toEqual('/b');
    expect(browser.path()).toEqual('/b');
  } finally {
    router.dispose();
    browser.restore();
  }
});

// Client-router protocol hardening: history-mode navigations to non-http(s)
// URLs must fail closed instead of handing javascript:/data: URLs to
// location.assign / location.replace.

import { expect, test } from 'vitest';
import { assertRejectsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { createRouter, type RouteConfig } from '../src/internal/router/client-router.ts';
import { installFakeBrowser } from './client-router-testlib.ts';

const UNSAFE_TARGETS = [
  { target: 'javascript:alert(1)', protocol: 'javascript:' },
  { target: 'data:text/html,<script>alert(1)</script>', protocol: 'data:' },
] as const;

function recordLocationCalls(): {
  calls: Array<{ method: 'assign' | 'replace'; url: string }>;
  restore(): void;
} {
  const location = globalThis.location;
  const calls: Array<{ method: 'assign' | 'replace'; url: string }> = [];
  const originalAssign = location.assign;
  const originalReplace = location.replace;
  location.assign = (url: string | URL) => {
    calls.push({ method: 'assign', url: String(url) });
  };
  location.replace = (url: string | URL) => {
    calls.push({ method: 'replace', url: String(url) });
  };
  return {
    calls,
    restore() {
      location.assign = originalAssign;
      location.replace = originalReplace;
    },
  };
}

test('history navigate rejects javascript: and data: URLs without touching location', async () => {
  for (const { target, protocol } of UNSAFE_TARGETS) {
    const browser = installFakeBrowser('/');
    const recorder = recordLocationCalls();
    const router = createRouter({
      mode: 'history',
      routes: [{ path: '/', tagName: 'home-page' }],
    });
    try {
      await assertRejectsIncludes(
        () => router.navigate(target),
        Error,
        `Refusing navigation to unsafe protocol "${protocol}"`,
      );
      expect(recorder.calls, target).toEqual([]);
      expect(browser.navigations, target).toEqual([]);
    } finally {
      router.dispose();
      recorder.restore();
      browser.restore();
    }
  }
});

test('history replace rejects javascript: and data: URLs without touching location', async () => {
  for (const { target, protocol } of UNSAFE_TARGETS) {
    const browser = installFakeBrowser('/');
    const recorder = recordLocationCalls();
    const router = createRouter({
      mode: 'history',
      routes: [{ path: '/', tagName: 'home-page' }],
    });
    try {
      await assertRejectsIncludes(
        () => router.replace(target),
        Error,
        `Refusing navigation to unsafe protocol "${protocol}"`,
      );
      expect(recorder.calls, target).toEqual([]);
      expect(browser.navigations, target).toEqual([]);
    } finally {
      router.dispose();
      recorder.restore();
      browser.restore();
    }
  }
});

test('a guard redirect to an unsafe protocol rejects without touching location', async () => {
  for (const { target, protocol } of UNSAFE_TARGETS) {
    const browser = installFakeBrowser('/');
    const recorder = recordLocationCalls();
    const routes: RouteConfig[] = [
      { path: '/', tagName: 'home-page' },
      { path: '/gated', tagName: 'gated-page', guard: () => Promise.resolve(target) },
    ];
    const router = createRouter({ mode: 'history', routes });
    try {
      await assertRejectsIncludes(
        () => router.navigate('/gated'),
        Error,
        `Refusing navigation to unsafe protocol "${protocol}"`,
      );
      expect(recorder.calls, target).toEqual([]);
      expect(browser.navigations, target).toEqual([]);
      expect(router.currentPath, target).toEqual('/');
    } finally {
      router.dispose();
      recorder.restore();
      browser.restore();
    }
  }
});

test('safe cross-origin http(s) navigations still assign and replace', async () => {
  const browser = installFakeBrowser('/');
  const recorder = recordLocationCalls();
  const router = createRouter({
    mode: 'history',
    routes: [{ path: '/', tagName: 'home-page' }],
  });
  try {
    await router.navigate('https://other.test/next');
    expect(recorder.calls).toEqual([{ method: 'assign', url: 'https://other.test/next' }]);
    await router.replace('https://other.test/next');
    expect(recorder.calls).toEqual([
      { method: 'assign', url: 'https://other.test/next' },
      { method: 'replace', url: 'https://other.test/next' },
    ]);
    expect(browser.navigations).toEqual([]);
    expect(router.currentPath).toEqual('/');
  } finally {
    router.dispose();
    recorder.restore();
    browser.restore();
  }
});

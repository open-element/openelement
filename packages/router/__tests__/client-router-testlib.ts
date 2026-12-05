// Sibling-test helpers for the client-router suites (ADR-0189 split): URLPattern guard,
// matcher-engine corpus, the Navigation-API fake browser and the process-level
// unhandledRejection trap, plus the View Transitions document stubs. Not a test file.

import { type RouteConfig } from '../src/internal/router/client-router.ts';
import { URLPatternRouter } from '../src/internal/router/url-pattern-router.ts';

if (typeof globalThis.URLPattern !== 'function') {
  throw new TypeError(
    'Client router tests require the Web Standard URLPattern API, which is unavailable in this runtime.',
  );
}

export const NativeURLPattern = globalThis.URLPattern;

export const routes: RouteConfig[] = [{ path: '/items/:id', tagName: 'item-page' }];

interface ExpectedRouteMatch {
  route: string | null;
  params: Record<string, string>;
}

interface MatcherEngine {
  name: string;
  table: URLPatternRouter<RouteConfig>;
}

export function concreteMatch(
  match: { route: RouteConfig; params: Record<string, string> } | null,
): ExpectedRouteMatch {
  return match === null
    ? { route: null, params: {} }
    : { route: match.route.tagName, params: Object.fromEntries(Object.entries(match.params)) };
}

export function matcherEngines(routes: RouteConfig[]): MatcherEngine[] {
  return [
    {
      name: 'native',
      table: new URLPatternRouter(routes, NativeURLPattern),
    },
  ];
}

export const semanticRoutes: RouteConfig[] = [
  { path: '/', tagName: 'home-page' },
  { path: '/static', tagName: 'static-page' },
  { path: '/docs/:slug', tagName: 'dynamic-doc-page' },
  { path: '/docs/new', tagName: 'static-doc-page' },
  { path: '/:locale?/guide/:page?', tagName: 'guide-page' },
  { path: '/assets/:path*', tagName: 'assets-page' },
  { path: '/assets/logo.svg', tagName: 'asset-logo-page' },
  { path: '/products/:slug{.+}', tagName: 'product-page' },
  { path: '/unicode/:value', tagName: 'unicode-page' },
  { path: '/items/:id', tagName: 'item-page' },
  { path: '/reserved/:__proto__/:prototype/:constructor', tagName: 'reserved-page' },
];

export const semanticCases: Array<{
  name: string;
  pathname: string;
  search: string;
  expected: ExpectedRouteMatch;
}> = [
  { name: 'static root', pathname: '/', search: '', expected: { route: 'home-page', params: {} } },
  {
    name: 'static path',
    pathname: '/static',
    search: '',
    expected: { route: 'static-page', params: {} },
  },
  {
    name: 'declaration order keeps the earlier dynamic route',
    pathname: '/docs/new',
    search: '',
    expected: { route: 'dynamic-doc-page', params: { slug: 'new' } },
  },
  {
    name: 'named parameter',
    pathname: '/docs/start',
    search: '',
    expected: { route: 'dynamic-doc-page', params: { slug: 'start' } },
  },
  {
    name: 'optional parameters absent',
    pathname: '/guide',
    search: '',
    expected: { route: 'guide-page', params: {} },
  },
  {
    name: 'optional page parameter',
    pathname: '/guide/api',
    search: '',
    expected: { route: 'guide-page', params: { page: 'api' } },
  },
  {
    name: 'optional locale and page parameters',
    pathname: '/zh/guide/api',
    search: '',
    expected: { route: 'guide-page', params: { locale: 'zh', page: 'api' } },
  },
  {
    name: 'repeat absent',
    pathname: '/assets',
    search: '',
    expected: { route: 'assets-page', params: {} },
  },
  {
    name: 'repeat captures multiple segments',
    pathname: '/assets/icons/ui/add.svg',
    search: '',
    expected: { route: 'assets-page', params: { path: 'icons/ui/add.svg' } },
  },
  {
    name: 'declaration order keeps the earlier repeat route',
    pathname: '/assets/logo.svg',
    search: '',
    expected: { route: 'assets-page', params: { path: 'logo.svg' } },
  },
  {
    name: 'named catch-all captures encoded multi-segment value',
    pathname: '/products/a%20b/c',
    search: '',
    expected: { route: 'product-page', params: { slug: 'a b/c' } },
  },
  {
    name: 'encoded Unicode parameter',
    pathname: '/unicode/%E2%98%83',
    search: '',
    expected: { route: 'unicode-page', params: { value: '☃' } },
  },
  {
    name: 'literal Unicode parameter',
    pathname: '/unicode/東京',
    search: '',
    expected: { route: 'unicode-page', params: { value: '東京' } },
  },
  {
    name: 'malformed path escape is preserved',
    pathname: '/docs/%E0%A4%A',
    search: '',
    expected: { route: 'dynamic-doc-page', params: { slug: '%E0%A4%A' } },
  },
  {
    name: 'query decoding, repeated keys, and path precedence',
    pathname: '/items/hello%20world',
    search: '?id=query&view=first&view=last&encoded=a%2Bb+two',
    expected: {
      route: 'item-page',
      params: { id: 'hello world' },
    },
  },
  {
    name: 'malformed query escapes are preserved',
    pathname: '/items/id',
    search: '?bad=%&also=%2&key%=value%',
    expected: {
      route: 'item-page',
      params: { id: 'id' },
    },
  },
  {
    name: 'reserved parameter names are omitted safely',
    pathname: '/reserved/a/b/c',
    search: '',
    expected: { route: 'reserved-page', params: {} },
  },
  {
    name: 'trailing slash does not match',
    pathname: '/docs/new/',
    search: '',
    expected: { route: null, params: {} },
  },
  {
    name: 'repeated slash does not match',
    pathname: '/docs//new',
    search: '',
    expected: { route: null, params: {} },
  },
  {
    name: 'repeat trailing slash does not match',
    pathname: '/assets/a/',
    search: '',
    expected: { route: null, params: {} },
  },
  {
    name: 'repeat empty segment does not match',
    pathname: '/assets/a//b',
    search: '',
    expected: { route: null, params: {} },
  },
];

// ─── Fake browser: Navigation API transport with a truthful entry stack ───
//
// A18-03 pilot P1 retired the History-API transport, so the fake browser now
// announces browser-driven navigations the way the platform does: a
// `navigate` event the router can intercept. `navigation.navigate()` is the
// router's commit path (the fake echoes the router's `info` marker back on
// the event), and `history.replaceState` stays the raw guard-veto restore
// write, which the platform announces with a `replace` navigate event.

interface FakeNavigateEvent {
  destination: { url: string };
  canIntercept: boolean;
  downloadRequest: unknown;
  sourceElement: { hasAttribute: (name: string) => boolean } | null;
  signal: AbortSignal;
  info: unknown;
  formData?: FormData | null;
  method?: string;
  navigationType?: string;
  intercepted: boolean;
  intercept(options: { handler: () => Promise<void> }): void;
  /** The captured intercept handler; runHandler drives it to completion. */
  runHandler(): Promise<void>;
}

interface FakeBrowser {
  /** navigation.navigate() calls the router issued, in order. */
  readonly navigations: Array<{ url: string; options: { history?: string; info?: unknown } }>;
  /** history.pushState/replaceState calls — under the Navigation API the router only restores with a raw write. */
  readonly historyCalls: Array<{ method: string; url: string }>;
  /** The live history entries, in browser URL space. */
  readonly entries: string[];
  /** Browser-driven navigation (link click / address-bar edit): pushes an entry and fires a navigate event with no info. */
  jumpTo(url: string): FakeNavigateEvent;
  /** Browser-driven back: moves the pointer to the previous entry before firing the navigate event. */
  back(): FakeNavigateEvent;
  /** Dispatch a hand-built navigate event (never mutates the entry stack). */
  fire(event: FakeNavigateEvent): void;
  /** A hand-built navigate event with the platform defaults filled in. */
  makeEvent(
    overrides: Partial<FakeNavigateEvent> & { destination: { url: string } },
  ): FakeNavigateEvent;
  /** Every announced navigate event, in order, with whether the router claimed it. */
  readonly announced: Array<{
    url: string;
    navigationType: string | undefined;
    info: unknown;
    intercepted: boolean;
  }>;
  /** The current router-visible path (hash without '#' in hash mode). */
  path(): string;
  /** Live `navigation` subscription count, for the dispose contract. */
  listenerCount(): number;
  restore(): void;
}

export function installFakeBrowser(initialUrl: string, initialBack: string[] = []): FakeBrowser {
  const descriptors = {
    location: Object.getOwnPropertyDescriptor(globalThis, 'location'),
    history: Object.getOwnPropertyDescriptor(globalThis, 'history'),
    navigation: Object.getOwnPropertyDescriptor(globalThis, 'navigation'),
  };
  const entries = [...initialBack, initialUrl];
  let pointer = entries.length - 1;
  // The document URL publishes only when a navigation commits. A
  // cross-document navigation announces its destination while the document
  // still shows the URL it is coming from — the platform behaviour the
  // router's fragment-only and restored-entry rules are written against.
  let liveUrl = initialUrl;
  // A browser-initiated navigation in flight: the entry it will commit to.
  let pending: { index: number; url: string } | null = null;
  const listeners = new Map<string, EventListener[]>();
  const navigations: Array<{ url: string; options: { history?: string; info?: unknown } }> = [];
  const historyCalls: Array<{ method: string; url: string }> = [];
  const announced: Array<{
    url: string;
    navigationType: string | undefined;
    info: unknown;
    intercepted: boolean;
  }> = [];

  const base = 'https://router.test';
  const toUrl = (url: string): URL => new URL(url, base);
  const currentUrl = (): URL => toUrl(liveUrl);

  /** Commit the in-flight browser-initiated navigation, if any. */
  const commitPending = (): void => {
    if (!pending) return;
    entries.length = pending.index;
    entries.push(pending.url);
    pointer = pending.index;
    liveUrl = pending.url;
    pending = null;
  };

  /** A raw history write supersedes the in-flight navigation and rewrites its entry. */
  const writeLiveEntry = (url: string, method: 'push' | 'replace'): void => {
    if (pending) {
      entries[pending.index] = url;
      pointer = pending.index;
      liveUrl = url;
      pending = null;
      return;
    }
    if (method === 'replace') {
      entries[pointer] = url;
    } else {
      entries.length = pointer + 1;
      entries.push(url);
      pointer++;
    }
    liveUrl = url;
  };

  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: {
      protocol: 'https:',
      get href() {
        return currentUrl().href;
      },
      get origin() {
        return currentUrl().origin;
      },
      get pathname() {
        return currentUrl().pathname;
      },
      get search() {
        return currentUrl().search;
      },
      get hash() {
        return currentUrl().hash;
      },
      assign() {},
      replace() {},
    },
  });

  const makeEvent = (
    overrides: Partial<FakeNavigateEvent> & { destination: { url: string } },
  ): FakeNavigateEvent => ({
    canIntercept: true,
    downloadRequest: null,
    sourceElement: null,
    signal: new AbortController().signal,
    info: undefined,
    intercepted: false,
    intercept(this: FakeNavigateEvent, options: { handler: () => Promise<void> }) {
      this.intercepted = true;
      this.runHandler = () => options.handler();
    },
    runHandler: () => Promise.resolve(),
    ...overrides,
  });

  /** Announce an event to the router and record whether it claimed it. */
  const announce = (event: FakeNavigateEvent): void => {
    for (const listener of listeners.get('navigate') ?? []) {
      (listener as (e: unknown) => void)(event);
    }
    announced.push({
      url: event.destination.url,
      navigationType: event.navigationType,
      info: event.info,
      intercepted: event.intercepted,
    });
  };

  /** Announce an event and, when the router claimed it, let the browser drive its handler. */
  const dispatch = (event: FakeNavigateEvent): Promise<void> | undefined => {
    announce(event);
    if (!event.intercepted) return undefined;
    return Promise.resolve(event.runHandler());
  };

  /** A browser-initiated navigation: announce it, commit its entry when it lands. */
  const browserNavigate = (url: string, index: number): FakeNavigateEvent => {
    pending = { index, url };
    const event = makeEvent({ destination: { url: toUrl(url).href } });
    const handled = dispatch(event);
    const settle = (): void => commitPending();
    if (handled === undefined) settle();
    else void handled.then(settle, settle);
    return event;
  };

  const historyWrite = (method: 'pushState' | 'replaceState', url: string): void => {
    historyCalls.push({ method, url });
    const mode = method === 'pushState' ? 'push' : 'replace';
    writeLiveEntry(url, mode);
    // The platform announces a history write with a navigate event; the
    // router's own guard-veto restore intercepts that event to supersede a
    // vetoed traverse (an unclaimed write would be a genuine navigation).
    void dispatch(
      makeEvent({ destination: { url: currentUrl().href }, navigationType: mode }),
    )?.catch(() => {});
  };

  Object.defineProperty(globalThis, 'history', {
    configurable: true,
    value: {
      pushState(_state: unknown, _title: string, url: string) {
        historyWrite('pushState', url);
      },
      replaceState(_state: unknown, _title: string, url: string) {
        historyWrite('replaceState', url);
      },
    },
  });

  Object.defineProperty(globalThis, 'navigation', {
    configurable: true,
    value: {
      addEventListener(type: string, listener: EventListener) {
        listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      },
      removeEventListener(type: string, listener: EventListener) {
        listeners.set(
          type,
          (listeners.get(type) ?? []).filter((entry) => entry !== listener),
        );
      },
      navigate(url: string, options: { history?: string; info?: unknown } = {}) {
        navigations.push({ url, options });
        const mode = options.history === 'replace' ? 'replace' : 'push';
        // A newer navigation aborts the in-flight browser-initiated one.
        pending = null;
        writeLiveEntry(url, mode);
        const handled = dispatch(
          makeEvent({
            destination: { url: currentUrl().href },
            info: options.info,
            navigationType: mode,
          }),
        );
        return { finished: handled ?? Promise.resolve() };
      },
    },
  });

  return {
    navigations,
    historyCalls,
    entries,
    announced,
    makeEvent,
    fire(event: FakeNavigateEvent) {
      // Announce only: hand-driven cases control when the intercept handler
      // runs (abort-before-handler, two traversals racing).
      announce(event);
    },
    jumpTo(url: string) {
      const from = currentUrl();
      const destination = toUrl(url);
      const sameDocument =
        destination.pathname === from.pathname && destination.search === from.search;
      if (sameDocument) {
        // Same-document navigations publish their URL before the event.
        writeLiveEntry(url, 'push');
        const event = makeEvent({ destination: { url: currentUrl().href } });
        void dispatch(event)?.catch(() => {});
        return event;
      }
      return browserNavigate(url, pointer + 1);
    },
    back() {
      if (pointer > 0) return browserNavigate(entries[pointer - 1] ?? '/', pointer - 1);
      return makeEvent({ destination: { url: currentUrl().href } });
    },
    path() {
      const raw = entries[pointer] ?? '/';
      if (raw.startsWith('#')) return raw.replace(/^#/, '') || '/';
      const url = toUrl(raw);
      return url.pathname + url.search;
    },
    listenerCount() {
      return listeners.get('navigate')?.length ?? 0;
    },
    restore() {
      for (const [key, descriptor] of Object.entries(descriptors)) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete (globalThis as Record<string, unknown>)[key];
      }
    },
  };
}

/** Guards are async; let the navigation flows drain. */
export async function flushBrowserNavigation(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

// ─── Adversarial dispose / guard-failure coverage (#1146, area 3) ───

/**
 * Process-level unhandledRejection trap (#1146-3d) — the node-host equivalent
 * of the former Deno-global 'unhandledrejection' listener: a registered
 * process handler keeps the run alive (node's default crash-on-unhandled is
 * suppressed) while the assertions report failures.
 */
export function trapUnhandledRejections(): { rejections: unknown[]; restore(): void } {
  const rejections: unknown[] = [];
  const onUnhandled = (reason: unknown): void => {
    rejections.push(reason);
  };
  process.on('unhandledrejection', onUnhandled);
  return {
    rejections,
    restore() {
      process.off('unhandledrejection', onUnhandled);
    },
  };
}

// ─── View Transitions (#1561): the render step inside startViewTransition ──

interface ViewTransitionStub {
  transitions: Array<() => unknown>;
  /** Invoke the update callback the way the browser would, resolving its done promise. */
  run: () => Promise<void>;
}

/** Install a fake `document` whose startViewTransition defers the callback to the test. */
export function installFakeDocument(): ViewTransitionStub {
  const transitions: Array<() => unknown> = [];
  const fake = {
    startViewTransition(callback: () => unknown) {
      transitions.push(callback);
      return {
        updateCallbackDone: Promise.resolve(),
      };
    },
  };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: fake });
  return {
    transitions,
    run: async () => {
      const callback = transitions[transitions.length - 1];
      if (!callback) throw new Error('no view transition captured');
      await callback();
    },
  };
}

export function restoreDocument(descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) Object.defineProperty(globalThis, 'document', descriptor);
  else delete (globalThis as Record<string, unknown>).document;
}

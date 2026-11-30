import process from 'node:process';
import { expect, test } from 'vitest';
import { assertRejectsIncludes, assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import {
  compileRouteMatcher,
  createRouter,
  matchRoute,
  type RouteConfig,
} from '../src/internal/router/client-router.ts';
import { RouteTable, type URLPatternConstructor } from '../src/internal/router/route-table.ts';

if (typeof globalThis.URLPattern !== 'function') {
  throw new TypeError(
    'Client router tests require the Web Standard URLPattern API, which is unavailable in this runtime.',
  );
}
const NativeURLPattern = globalThis.URLPattern;

const routes: RouteConfig[] = [{ path: '/items/:id', tagName: 'item-page' }];

test('client router keeps decoded path parameters separate from query', () => {
  const match = matchRoute('/items/hello%20world', '?id=query&view=full', routes);
  expect(match?.params.id).toEqual('hello world');
  expect(match?.params.view).toEqual(undefined);
  expect(match?.searchParams.get('view')).toEqual('full');
});

test('client router decodes query components exactly once', () => {
  const cases = [
    ['?value=%25', '%'],
    ['?value=%2525', '%25'],
    ['?value=hello+world', 'hello world'],
    ['?value=%2B', '+'],
  ] as const;
  for (const [search, expected] of cases) {
    expect(matchRoute('/items/id', search, routes)?.searchParams.get('value')).toEqual(expected);
  }
});

test('client router preserves malformed query escapes without aborting matching', () => {
  const match = matchRoute('/items/id', '?bad=%&also=%2&key%=value%', routes);
  expect(match?.searchParams.get('bad')).toEqual('%');
  expect(match?.searchParams.get('also')).toEqual('%2');
  expect(match?.searchParams.get('key%')).toEqual('value%');
});

interface ExpectedRouteMatch {
  route: string | null;
  params: Record<string, string>;
}

interface MatcherEngine {
  name: string;
  table: RouteTable<RouteConfig>;
}

function concreteMatch(
  match: { route: RouteConfig; params: Record<string, string> } | null,
): ExpectedRouteMatch {
  return match === null
    ? { route: null, params: {} }
    : { route: match.route.tagName, params: Object.fromEntries(Object.entries(match.params)) };
}

function matcherEngines(routes: RouteConfig[]): MatcherEngine[] {
  return [
    {
      name: 'native',
      table: new RouteTable(routes, NativeURLPattern),
    },
  ];
}

const semanticRoutes: RouteConfig[] = [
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

const semanticCases: Array<{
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

test('RouteTable and URLPattern engines agree on the semantic corpus', () => {
  const engines = matcherEngines(semanticRoutes);
  const compiled = compileRouteMatcher(semanticRoutes);

  for (const testCase of semanticCases) {
    const results = engines.map(({ name, table }) => ({
      name,
      result: concreteMatch(table.match(testCase.pathname, testCase.search)),
    }));
    const canonical = results[0].result;
    expect(canonical, `${testCase.name}: native expected result`).toEqual(testCase.expected);
    for (const { name, result } of results) {
      expect(result, `${testCase.name}: ${name} differs from native`).toEqual(canonical);
    }

    const publicResult = concreteMatch(
      matchRoute(testCase.pathname, testCase.search, semanticRoutes),
    );
    const compiledResult = concreteMatch(compiled.match(testCase.pathname, testCase.search));
    expect(publicResult, `${testCase.name}: public matchRoute differs`).toEqual(canonical);
    expect(compiledResult, `${testCase.name}: compiled matcher differs`).toEqual(canonical);
  }
});

test('RouteTable preserves the 5,000-route static candidate regression', () => {
  const largeRoutes = Array.from({ length: 5_000 }, (_, index) => ({
    path: `/catalog/${index}/details`,
    tagName: `catalog-${index}`,
  }));
  const table = new RouteTable(largeRoutes, NativeURLPattern);
  const compiled = compileRouteMatcher(largeRoutes);

  const expected = { route: 'catalog-4999', params: {} };
  expect(concreteMatch(table.match('/catalog/4999/details', ''))).toEqual(expected);
  expect(concreteMatch(compiled.match('/catalog/4999/details', ''))).toEqual(expected);
  expect(table.candidateCount('/catalog/4999/details')).toEqual(1);
  expect(compiled.candidateCount('/catalog/4999/details')).toEqual(1);
});

test('RouteTable rejects malformed URLPattern patterns consistently', () => {
  const malformedPatterns = [
    '/foo/:',
    '/foo/bar?',
    '/foo/bar+',
    '/foo/(bar',
    '/foo/?bar',
    '/foo/:name{(?:a}',
  ];
  const constructors: Array<[string, URLPatternConstructor]> = [['native', NativeURLPattern]];

  for (const path of malformedPatterns) {
    for (const [, Pattern] of constructors) {
      assertThrowsIncludes(
        () => new RouteTable([{ path, tagName: 'bad-page' }], Pattern),
        TypeError,
      );
    }
    const routes: RouteConfig[] = [{ path, tagName: 'bad-page' }];
    assertThrowsIncludes(() => compileRouteMatcher(routes), TypeError);
    assertThrowsIncludes(() => matchRoute('/foo/bar', '', routes), TypeError);
  }
});

test('RouteTable classifies methods, HEAD, base paths, and trailing-slash policy', () => {
  type MethodRoute = RouteConfig & { methods: readonly string[] };
  const methodRoutes: MethodRoute[] = [
    { path: '/items/:id', tagName: 'item', methods: ['GET', 'POST'] },
  ];
  const tables = [
    new RouteTable(methodRoutes, NativeURLPattern, {
      basePath: '/api',
      trailingSlash: 'ignore',
    }),
  ];

  const expected = [
    { kind: 'match', route: 'item', params: { id: 'a b' } },
    { kind: 'match', route: 'item', params: { id: 'a b' } },
    { kind: 'match', route: 'item', params: { id: 'a b' } },
    { kind: 'method-not-allowed', allow: ['GET', 'HEAD', 'POST'] },
    { kind: 'not-found' },
  ];
  for (const table of tables) {
    const actual = [
      table.resolve('/api/items/a%20b/', '', 'GET'),
      table.resolve('/api/items/a%20b/', '', 'HEAD'),
      table.resolve('/api/items/a%20b/', '', 'POST'),
      table.resolve('/api/items/a%20b/', '', 'DELETE'),
      table.resolve('/items/a%20b/', '', 'GET'),
    ].map((resolution) =>
      resolution.kind === 'match'
        ? {
            kind: resolution.kind,
            route: resolution.route.tagName,
            params: Object.fromEntries(Object.entries(resolution.params)),
          }
        : resolution,
    );
    expect(actual as unknown).toEqual(expected as unknown);
  }
});

test('static RouteTable lookup preserves URLPattern Unicode normalization', () => {
  const unicodeRoutes: RouteConfig[] = [{ path: '/café', tagName: 'cafe-page' }];
  for (const { table } of matcherEngines(unicodeRoutes)) {
    expect(table.match('/café')?.route.tagName).toEqual('cafe-page');
    expect(table.match('/caf%C3%A9')?.route.tagName).toEqual('cafe-page');
  }
});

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

function installFakeBrowser(initialUrl: string, initialBack: string[] = []): FakeBrowser {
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
async function flushBrowserNavigation(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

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

// ─── Adversarial dispose / guard-failure coverage (#1146, area 3) ───

/**
 * Process-level unhandledRejection trap (#1146-3d) — the node-host equivalent
 * of the former Deno-global 'unhandledrejection' listener: a registered
 * process handler keeps the run alive (node's default crash-on-unhandled is
 * suppressed) while the assertions report failures.
 */
function trapUnhandledRejections(): { rejections: unknown[]; restore(): void } {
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

// ─── View Transitions (#1561): the render step inside startViewTransition ──

interface ViewTransitionStub {
  transitions: Array<() => unknown>;
  /** Invoke the update callback the way the browser would, resolving its done promise. */
  run: () => Promise<void>;
}

/** Install a fake `document` whose startViewTransition defers the callback to the test. */
function installFakeDocument(): ViewTransitionStub {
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

function restoreDocument(descriptor: PropertyDescriptor | undefined): void {
  if (descriptor) Object.defineProperty(globalThis, 'document', descriptor);
  else delete (globalThis as Record<string, unknown>).document;
}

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

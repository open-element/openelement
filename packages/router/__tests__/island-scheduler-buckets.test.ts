// Island-scheduler buckets: the #605 open:ready contract per strategy bucket, the
// #1544/B2 host coverage rows and media-strategy semantics.
import { expect, test } from 'vitest';
import { createIslandScheduler } from '../src/vite/internal/ssg/island-scheduler.ts';
import {
  FakeElement,
  STRATEGIES,
  makeDoc,
  makeWin,
  mapWith,
  treeWithShadowTags,
  treeWithTags,
} from './island-scheduler-testlib.ts';
import type { ReadyEvent } from './island-scheduler-testlib.ts';

test('#605/B2 deviation: a declared bucket with no host is silent, and detail.islands is the activated subset', () => {
  // Side by side, the letter and the current behaviour: the declared lists are
  // all non-empty (so #605's letter fires four events), and the page hosts one
  // tag, so exactly one event fires and it names only what activated.
  const readyEvents: ReadyEvent[] = [];
  const loaded: string[] = [];
  let idleCallback: (() => void) | null = null;
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({
      requestIdleCallback: (fn: () => void) => (idleCallback = fn),
      // No IntersectionObserver: `visible` resolves synchronously, so the
      // bucket's decision is observable without a fake observer.
    }),
    doc: makeDoc(treeWithTags('x-load'), readyEvents),
    map: {
      'x-load': () => {
        loaded.push('x-load');
        return Promise.resolve();
      },
      'x-only': () => {
        loaded.push('x-only');
        return Promise.resolve();
      },
      'x-idle': () => {
        loaded.push('x-idle');
        return Promise.resolve();
      },
      'x-visible': () => {
        loaded.push('x-visible');
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({
      load: ['x-load', 'x-only'],
      only: ['x-only'],
      idle: ['x-idle'],
      visible: ['x-visible'],
    }),
    onIslandLoaded: null,
  });
  idleCallback!();
  // Only the hosted tag ever loaded, and only its bucket spoke.
  expect(loaded).toEqual(['x-load']);
  expect(readyEvents).toEqual([{ strategy: 'load', islands: ['x-load'] }]);
  // The unhosted declarations were NOT consumed, so a host appearing later
  // (a media-query change, a streamed-in fragment) can still activate them —
  // this is a deferral, never a drop.
  expect(readyEvents.every((event) => event.islands.every((tag) => tag === 'x-load'))).toEqual(
    true,
  );
});

test('#605 load and only buckets fire open:ready immediately for the tags this page hosts', async () => {
  const readyEvents: ReadyEvent[] = [];
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(),
    doc: makeDoc(treeWithTags('x-load', 'x-only'), readyEvents),
    map: mapWith(['x-load', 'x-only']),
    strategies: STRATEGIES({ load: ['x-load'], only: ['x-only'] }),
    onIslandLoaded: null,
  });
  expect(typeof scheduler.observeVisible).toEqual('function');
  expect(readyEvents).toEqual([
    { strategy: 'load', islands: ['x-load'] },
    { strategy: 'only', islands: ['x-only'] },
  ]);
  // The import factories were invoked (entries consumed).
  await Promise.resolve();
});

test('#605 idle bucket fires open:ready when idle time arrives', () => {
  const readyEvents: ReadyEvent[] = [];
  let idleCallback: (() => void) | null = null;
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({ requestIdleCallback: (fn: () => void) => (idleCallback = fn) }),
    doc: makeDoc(treeWithTags('x-idle'), readyEvents),
    map: mapWith(['x-idle']),
    strategies: STRATEGIES({ idle: ['x-idle'] }),
    onIslandLoaded: null,
  });
  // Not yet: idle deferral means no import and no event so far.
  expect(readyEvents).toEqual([]);
  idleCallback!();
  expect(readyEvents).toEqual([{ strategy: 'idle', islands: ['x-idle'] }]);
});

test('#605 idle fallback defers through setTimeout with the injected policy timeout', () => {
  const readyEvents: ReadyEvent[] = [];
  const scheduled: [() => void, number][] = [];
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    // Neither requestIdleCallback nor requestAnimationFrame exists: the
    // injected element policy constant (IDLE_FALLBACK_TIMEOUT_MS) is the delay.
    win: makeWin({
      setTimeout: (fn: () => void, delay?: number) => {
        scheduled.push([fn, delay ?? 0]);
        return 0;
      },
    }),
    doc: makeDoc(treeWithTags('x-idle'), readyEvents),
    map: mapWith(['x-idle']),
    strategies: STRATEGIES({ idle: ['x-idle'] }),
    onIslandLoaded: null,
  });
  expect(readyEvents).toEqual([]);
  expect(scheduled.length).toEqual(1);
  expect(scheduled[0][1]).toEqual(25);
  scheduled[0][0]();
  expect(readyEvents).toEqual([{ strategy: 'idle', islands: ['x-idle'] }]);
});

test('#605 empty buckets never fire open:ready', () => {
  const readyEvents: ReadyEvent[] = [];
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(),
    doc: makeDoc(new FakeElement('body'), readyEvents),
    map: {},
    strategies: STRATEGIES(),
    onIslandLoaded: null,
  });
  expect(readyEvents).toEqual([]);
});

test('#1544/B2: a bucket whose tags have no host on this page starts no load and fires no open:ready', async () => {
  const readyEvents: ReadyEvent[] = [];
  const loaded: string[] = [];
  const map: Record<string, () => Promise<unknown>> = {
    'x-load': () => {
      loaded.push('x-load');
      return Promise.resolve();
    },
    'x-idle': () => {
      loaded.push('x-idle');
      return Promise.resolve();
    },
  };
  let idleCallback: (() => void) | null = null;
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({ requestIdleCallback: (fn: () => void) => (idleCallback = fn) }),
    // A page with NO island host at all — the zero-island page shape.
    doc: makeDoc(treeWithTags(), readyEvents),
    map,
    strategies: STRATEGIES({ load: ['x-load'], idle: ['x-idle'] }),
    onIslandLoaded: null,
  });
  idleCallback!();
  await Promise.resolve();
  expect(loaded).toEqual([]);
  expect(readyEvents).toEqual([]);
  // The factories are still in the map: nothing was consumed, so a host that
  // appears later can still activate the island.
  expect(typeof map['x-load']).toEqual('function');
  expect(typeof map['x-idle']).toEqual('function');
});

// #1544/B2 follow-up (R3 lane): the ready-time scan is not the last word.
// An enhanced response morphs new HTML into the page, so an island host can
// arrive AFTER the initial scan — and a host this page did not carry at ready
// time used to keep its island dead forever (user-visible: an island delivered
// by an enhanced response never became interactive, while the same island
// hydrated normally on a page that declared the host up front). observeVisible()
// is the post-morph rescan path the client runtime already calls (#562); it must
// re-run the eager buckets too.

test('#1544/B2 follow-up: a host arriving after the ready scan activates on the next rescan, exactly once', async () => {
  const readyEvents: ReadyEvent[] = [];
  const loaded: string[] = [];
  const body = treeWithTags(); // zero-island page shape at ready time
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(),
    doc: makeDoc(body, readyEvents),
    map: {
      'x-late': () => {
        loaded.push('x-late');
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ load: ['x-late'] }),
    onIslandLoaded: null,
  });
  // Ready time: no host, so no load and no event (the B2 gate above).
  expect(loaded).toEqual([]);
  expect(readyEvents).toEqual([]);

  // The morph lands: the host is in the tree, and the post-morph rescan runs.
  body.children.push(new FakeElement('x-late'));
  scheduler.observeVisible();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
  expect(readyEvents).toEqual([{ strategy: 'load', islands: ['x-late'] }]);

  // Idempotent: repeated rescans are silent — the activated tag is out of the
  // map, so open:ready stays one event per activation rather than one per scan.
  scheduler.observeVisible();
  scheduler.observeVisible();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
  expect(readyEvents).toEqual([{ strategy: 'load', islands: ['x-late'] }]);
});

test('#1544/B2: a bucket fires open:ready with exactly the tags this page carries', () => {
  const readyEvents: ReadyEvent[] = [];
  const loaded: string[] = [];
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(),
    // Two declared islands, one host: only the hosted tag activates.
    doc: makeDoc(treeWithTags('x-present'), readyEvents),
    map: {
      'x-present': () => {
        loaded.push('x-present');
        return Promise.resolve();
      },
      'x-absent': () => {
        loaded.push('x-absent');
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ load: ['x-present', 'x-absent'] }),
    onIslandLoaded: null,
  });
  expect(loaded).toEqual(['x-present']);
  expect(readyEvents).toEqual([{ strategy: 'load', islands: ['x-present'] }]);
});

test('#1544/B2: the host is found through shadow roots (#562), not only in the light DOM', () => {
  const readyEvents: ReadyEvent[] = [];
  const loaded: string[] = [];
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(),
    // Islands live inside page-element DSD shadow roots: a document-level
    // querySelectorAll never sees them, so the gate must descend.
    doc: makeDoc(treeWithShadowTags('x-nested'), readyEvents),
    map: {
      'x-nested': () => {
        loaded.push('x-nested');
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ load: ['x-nested'] }),
    onIslandLoaded: null,
  });
  expect(loaded).toEqual(['x-nested']);
  expect(readyEvents).toEqual([{ strategy: 'load', islands: ['x-nested'] }]);
});

test('#1544/B2: a media island with no host fires nothing, and a later matching query still cannot start it', () => {
  const readyEvents: ReadyEvent[] = [];
  const loaded: string[] = [];
  const listeners: Array<(event: { matches: boolean }) => void> = [];
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(),
    doc: makeDoc(treeWithTags('x-other'), readyEvents),
    map: {
      'x-media': () => {
        loaded.push('x-media');
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ media: ['x-media'] }),
    mediaQueries: {
      'x-media': {
        matches: false,
        addEventListener: (_type: string, fn: (event: { matches: boolean }) => void) => {
          listeners.push(fn);
        },
      },
    } as unknown as Record<string, MediaQueryList>,
    onIslandLoaded: null,
  });
  expect(listeners.length).toEqual(1);
  listeners[0]({ matches: true });
  expect(loaded).toEqual([]);
  expect(readyEvents).toEqual([]);
});

// ─── F01: the post-morph rescan covers every deferred strategy ─────────
//
// Each strategy's ready-time opportunity is one-shot: load/only run at
// construct, idle runs when the browser first idles, media runs at construct
// or on a match change, visible observes the hosts that exist. A morph can
// deliver the FIRST host for a tag after that opportunity was spent; the map
// entry is the only one-shot guard, so a still-unconsumed factory must be
// re-armed by the post-morph rescan or the island stays dead forever (F01).

test('strategies without a media key are the same as an empty media bucket', () => {
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(),
    doc: makeDoc(treeWithTags(), []),
    map: {},
    strategies: { load: [], only: [], visible: [], idle: [] },
    onIslandLoaded: null,
  });
  expect(typeof scheduler.observeVisible).toEqual('function');
});

test('a media tag with no matchMedia result is skipped with a warning', () => {
  const warnings: string[] = [];
  createIslandScheduler({
    log: {
      warn: (...args: unknown[]) => {
        warnings.push(String(args[0]));
      },
    },
    idleFallbackTimeoutMs: 25,
    win: makeWin(),
    doc: makeDoc(treeWithTags('x-media'), []),
    map: mapWith(['x-media']),
    strategies: STRATEGIES({ media: ['x-media'] }),
    mediaQueries: {},
    onIslandLoaded: null,
  });
  expect(warnings.some((warning) => warning.includes('x-media'))).toEqual(true);
});

test('a media query with neither listener API registers nothing and stays silent', () => {
  let loaded = 0;
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(),
    doc: makeDoc(treeWithTags('x-media'), []),
    map: {
      'x-media': () => {
        loaded += 1;
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ media: ['x-media'] }),
    mediaQueries: { 'x-media': { matches: false } } as unknown as Record<string, MediaQueryList>,
    onIslandLoaded: null,
  });
  expect(loaded).toEqual(0);
});

test('a legacy addListener-only media query activates on a later matching change', () => {
  let loaded = 0;
  let listener: ((event: { matches: boolean }) => void) | undefined;
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(),
    doc: makeDoc(treeWithTags('x-media'), []),
    map: {
      'x-media': () => {
        loaded += 1;
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ media: ['x-media'] }),
    mediaQueries: {
      'x-media': {
        matches: false,
        addListener: (fn: (event: { matches: boolean }) => void) => {
          listener = fn;
        },
      },
    } as unknown as Record<string, MediaQueryList>,
    onIslandLoaded: null,
  });
  listener!({ matches: false });
  expect(loaded).toEqual(0);
  listener!({ matches: true });
  expect(loaded).toEqual(1);
});

test('host marker buckets resolve in one fused traversal with rank, fallback and tie semantics', () => {
  const readyEvents: ReadyEvent[] = [];
  const marked = (tag: string, marker: string | null) => {
    const element = new FakeElement(tag);
    Object.assign(element, {
      getAttribute: (name: string) => (name === 'data-island-activate' ? marker : null),
    });
    return element;
  };
  const body = new FakeElement('body');
  const idleHost = marked('x-idle', 'idle');
  const rankMedia = marked('x-rank', 'media');
  const rankVisible = marked('x-rank', 'visible');
  const tieOnly = marked('x-tie', 'only');
  const tieLoad = marked('x-tie', 'load');
  const unknown = marked('x-unknown', 'bogus');
  const plain = marked('x-plain', null);
  body.children.push(idleHost, rankMedia, rankVisible, tieOnly, tieLoad, unknown, plain);

  const queries: string[] = [];
  const doc = makeDoc(body, readyEvents);
  const queryRoot = body.querySelectorAll.bind(body);
  Object.assign(doc, {
    querySelector: (selector: string) => (selector === '[data-island-activate]' ? plain : null),
    querySelectorAll: (selector: string) => {
      queries.push(selector);
      return queryRoot(selector);
    },
  });

  let idleCallback: (() => void) | null = null;
  const tags = ['x-plain', 'x-idle', 'x-rank', 'x-tie', 'x-unknown', 'x-missing'];
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({ requestIdleCallback: (fn: () => void) => (idleCallback = fn) }),
    doc,
    map: mapWith(tags),
    strategies: STRATEGIES({ load: tags }),
    onIslandLoaded: null,
  });

  // One document-level tag-list query, in strategy-map order, instead of one
  // full scan per declared tag.
  expect(queries.filter((selector) => selector.includes(','))).toEqual([tags.join(',')]);
  // Rank picks visible over media; a rank tie keeps the first host's bucket;
  // unknown markers and hostless tags keep the default bucket.
  expect(readyEvents).toEqual([
    { strategy: 'load', islands: ['x-plain', 'x-unknown'] },
    { strategy: 'only', islands: ['x-tie'] },
    { strategy: 'visible', islands: ['x-rank'] },
  ]);
  idleCallback!();
  expect(readyEvents).toEqual([
    { strategy: 'load', islands: ['x-plain', 'x-unknown'] },
    { strategy: 'only', islands: ['x-tie'] },
    { strategy: 'visible', islands: ['x-rank'] },
    { strategy: 'idle', islands: ['x-idle'] },
  ]);
});

test('an empty strategy map skips the host-marker query instead of querying an empty selector', () => {
  const queries: string[] = [];
  const body = new FakeElement('body');
  const doc = makeDoc(body, []);
  Object.assign(doc, {
    querySelector: () => new FakeElement('x-any'),
    querySelectorAll: (selector: string) => {
      queries.push(selector);
      return body.querySelectorAll(selector);
    },
  });
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(),
    doc,
    map: {},
    strategies: STRATEGIES(),
    onIslandLoaded: null,
  });
  expect(typeof scheduler.observeVisible).toEqual('function');
  expect(queries).toEqual([]);
});

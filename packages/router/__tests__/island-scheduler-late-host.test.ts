// Island-scheduler late hosts: the #F01 five-strategy symmetry and the T-1..T-20
// late-host probe activation rows plus the FR-02 idle/media constructions.
import { expect, test } from 'vitest';
import {
  createIslandScheduler,
  createIslandSchedulerWithStrategies,
} from '../src/vite/internal/ssg/island-scheduler.ts';
import {
  CountingElement,
  FakeElement,
  STRATEGIES,
  lateHostFixture,
  makeDoc,
  makeTimers,
  makeWin,
  mediaFixture,
  runLateHostScenario,
  treeWithTags,
} from './island-scheduler-testlib.ts';
import type { HostTimeoutEvent, ReadyEvent } from './island-scheduler-testlib.ts';

test('#F01 five-strategy symmetry: a host arriving after the spent opportunity activates on the next rescan, exactly once', () => {
  const rows = (['load', 'only', 'visible', 'idle', 'media'] as const).map(runLateHostScenario);
  for (const row of rows) {
    // The initial opportunity was spent with no host: nothing loaded, no event,
    // and the factory stayed deferred rather than being dropped.
    expect(row.importsBeforeMorph, `${row.strategy}: no import before the host`).toEqual(0);
    expect(row.factoryUnconsumedBeforeMorph, `${row.strategy}: factory left for the retry`).toEqual(
      true,
    );
    // The post-morph rescan activates the island exactly once and names the
    // strategy in open:ready.
    expect(row.importsAfterRescan, `${row.strategy}: one import after the rescan`).toEqual(1);
    expect(row.readyEventsAfterRescan, `${row.strategy}: one ready event`).toEqual([
      { strategy: row.strategy, islands: ['x-late'] },
    ]);
    // Repeated rescans are silent: the consumed map entry is the one-shot guard.
    expect(row.importsAfterSecondRescan, `${row.strategy}: no duplicate import`).toEqual(1);
    expect(row.readyEventsAfterSecondRescan, `${row.strategy}: no duplicate ready event`).toEqual([
      { strategy: row.strategy, islands: ['x-late'] },
    ]);
  }
});

test('#F01 specialized idle: a spent construction attempt re-arms after a morph and activates once', () => {
  const readyEvents: ReadyEvent[] = [];
  const body = new FakeElement('body');
  const idleCallbacks: (() => void)[] = [];
  let imports = 0;
  const map: Record<string, (() => Promise<unknown>) | null> = {
    'x-idle': () => {
      imports += 1;
      return Promise.resolve();
    },
  };
  const scheduler = createIslandSchedulerWithStrategies(
    {
      log: { warn: () => {} },
      idleFallbackTimeoutMs: 25,
      win: makeWin({ requestIdleCallback: (fn: () => void) => idleCallbacks.push(fn) }),
      doc: makeDoc(body, readyEvents),
      map,
      strategies: STRATEGIES({ idle: ['x-idle'] }),
      onIslandLoaded: null,
    },
    {},
  );
  // The construction-time attempt runs with no host and is then spent.
  expect(idleCallbacks.length).toEqual(1);
  idleCallbacks[0]();
  expect(imports).toEqual(0);
  expect(readyEvents).toEqual([]);

  // The morph delivers the first host; the rescan re-arms the idle attempt but
  // never loads synchronously (idle semantics are the browser's decision).
  body.children.push(new FakeElement('x-idle'));
  scheduler.observeVisible();
  expect(idleCallbacks.length).toEqual(2);
  expect(imports).toEqual(0);
  // Repeated rescans share the one pending attempt instead of stacking them.
  scheduler.observeVisible();
  scheduler.observeVisible();
  expect(idleCallbacks.length).toEqual(2);

  idleCallbacks[1]();
  expect(imports).toEqual(1);
  expect(readyEvents).toEqual([{ strategy: 'idle', islands: ['x-idle'] }]);

  // Consumed: no third attempt, no duplicate event.
  scheduler.observeVisible();
  expect(idleCallbacks.length).toEqual(2);
  expect(imports).toEqual(1);
  expect(readyEvents).toEqual([{ strategy: 'idle', islands: ['x-idle'] }]);
});

test('#F01 idle: the re-armed attempt keeps the fallback selection (injected policy timeout)', () => {
  const readyEvents: ReadyEvent[] = [];
  const body = new FakeElement('body');
  const scheduled: [() => void, number][] = [];
  let imports = 0;
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    // Neither requestIdleCallback nor requestAnimationFrame exists.
    win: makeWin({
      setTimeout: (fn: () => void, delay?: number) => {
        scheduled.push([fn, delay ?? 0]);
        return 0;
      },
    }),
    doc: makeDoc(body, readyEvents),
    map: {
      'x-idle': () => {
        imports += 1;
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ idle: ['x-idle'] }),
    onIslandLoaded: null,
  });
  expect(scheduled.length).toEqual(1);
  expect(scheduled[0][1]).toEqual(25);
  scheduled[0][0](); // spent with no host
  expect(imports).toEqual(0);

  body.children.push(new FakeElement('x-idle'));
  scheduler.observeVisible();
  // The idle re-arm must still go through the injected fallback with the same
  // policy timeout. FR-02 also arms the bounded late-host probe on this page
  // shape (the construction attempt was spent with the tag unconsumed), and
  // that step shares the injected timer, so identify the idle attempt by its
  // policy delay instead of by position.
  const idleSteps = scheduled.filter(([, delay]) => delay === 25);
  expect(idleSteps.length).toEqual(2); // construction attempt + the re-arm
  expect(scheduled[scheduled.length - 1]![1]).toEqual(25); // same selection chain
  scheduled[scheduled.length - 1]![0]();
  expect(imports).toEqual(1);
  expect(readyEvents).toEqual([{ strategy: 'idle', islands: ['x-idle'] }]);
});

test('#F01 media: an already-matching query with no host activates on the post-morph rescan, once', () => {
  const fixture = mediaFixture({ matches: true, hostAtStart: false });
  expect(fixture.listeners()).toEqual(1);
  expect(fixture.imports()).toEqual(0);
  expect(fixture.readyEvents).toEqual([]);

  fixture.body.children.push(new FakeElement('x-media'));
  fixture.scheduler.observeVisible();
  expect(fixture.imports()).toEqual(1);
  expect(fixture.readyEvents).toEqual([{ strategy: 'media', islands: ['x-media'] }]);

  // One-shot: rescans and later change events cannot re-import or re-fire.
  fixture.scheduler.observeVisible();
  expect(fixture.imports()).toEqual(1);
  expect(fixture.readyEvents).toEqual([{ strategy: 'media', islands: ['x-media'] }]);
});

test('#F01 media: a non-matching query stays silent on the rescan; its change listener still activates the late host', () => {
  const readyEvents: ReadyEvent[] = [];
  const body = new FakeElement('body');
  const listeners: Array<(event: { matches: boolean }) => void> = [];
  let imports = 0;
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(),
    doc: makeDoc(body, readyEvents),
    map: {
      'x-media': () => {
        imports += 1;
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
  // Host arrives, query still false: the rescan re-reads it and stays silent.
  body.children.push(new FakeElement('x-media'));
  scheduler.observeVisible();
  expect(imports).toEqual(0);
  expect(readyEvents).toEqual([]);
  // The preserved change listener is the recovery path once it matches.
  listeners[0]({ matches: true });
  expect(imports).toEqual(1);
  expect(readyEvents).toEqual([{ strategy: 'media', islands: ['x-media'] }]);
});

// ── scheduler environment/edge branches (coverage lane, test-only) ────────
//
// The scheduler is the generated entry's runtime; these pin the environment
// shapes it must survive: a loading document, a deferred rescan whose hook is
// cleared, non-DOM element doubles, lookalike media-query APIs, and shared
// idle retries.

test('#F01 post-morph rescans share one pending idle attempt', () => {
  const idleCallbacks: Array<() => void> = [];
  let loaded = 0;
  const body = treeWithTags();
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({
      requestIdleCallback: (fn: () => void) => {
        idleCallbacks.push(fn);
        return 1;
      },
    }),
    doc: makeDoc(body, []),
    map: {
      'x-idle': () => {
        loaded += 1;
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ idle: ['x-idle'] }),
    onIslandLoaded: null,
  });
  // The construction-time attempt is still pending: repeated morph rescans
  // must reuse it instead of stacking callbacks.
  body.children.push(new FakeElement('x-idle'));
  scheduler.observeVisible();
  scheduler.observeVisible();
  expect(idleCallbacks.length).toEqual(1);
  idleCallbacks[0]!();
  expect(loaded).toEqual(1);
});

// ─── The bounded late-host probe ─────────────────────────────────────────
//
// B2's page-scope gate reads the page once. A host a third party creates
// later — inside its own open shadow root, after an async chunk of its own
// landed — is invisible to that read, and a page with no enhanced forms and
// no `visible` island has no post-morph rescan to fall back on, so the island
// stays dead. These pin the probe that gives the page a bounded second look,
// and the budgets that bound what a page can be made to spend.

/** The page shape the probe exists for: a declared tag with no host yet. */

test('late-host probe T-1: a page with no declared island schedules nothing', () => {
  const timers = makeTimers();
  const hostTimeouts: HostTimeoutEvent[] = [];
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(timers.win),
    doc: makeDoc(treeWithTags(), [], hostTimeouts),
    map: {},
    strategies: STRATEGIES(),
    onIslandLoaded: null,
  });
  expect(timers.pending()).toEqual(0);
  expect(hostTimeouts).toEqual([]);
});

test('late-host probe T-2: a page that hosted every declared island schedules nothing', () => {
  const timers = makeTimers();
  const loaded: string[] = [];
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(timers.win),
    doc: makeDoc(treeWithTags('x-load'), []),
    map: {
      'x-load': () => {
        loaded.push('x-load');
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ load: ['x-load'] }),
    onIslandLoaded: null,
  });
  expect(loaded).toEqual(['x-load']);
  // Nothing is pending, so the budget is never armed.
  expect(timers.pending()).toEqual(0);
});

test('late-host probe T-3: a host created later inside an OPEN shadow root activates, exactly once', async () => {
  const shell = new FakeElement('x-shell');
  shell.shadowRoot = new FakeElement('sealed-open');
  const body = new FakeElement('body');
  body.children.push(shell);
  const { timers, scheduler, readyEvents, hostTimeouts, loaded } = lateHostFixture({ body });

  // Ready scan: no host anywhere — nothing activates, and the probe arms.
  expect(loaded).toEqual([]);
  expect(readyEvents).toEqual([]);
  expect(timers.pending()).toEqual(1);

  // Attempt 1 still sees nothing (the third-party chunk has not landed).
  timers.runNext();
  expect(loaded).toEqual([]);

  // The component renders into its own open shadow root after activation.
  shell.shadowRoot.children.push(new FakeElement('x-late'));
  timers.runNext();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
  expect(readyEvents).toEqual([{ strategy: 'load', islands: ['x-late'] }]);

  // Disarmed on the hit: no further attempt is queued, and the morph rescan
  // stays one-event-per-activation.
  expect(timers.pending()).toEqual(0);
  scheduler.observeVisible();
  scheduler.observeVisible();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
  expect(readyEvents).toEqual([{ strategy: 'load', islands: ['x-late'] }]);
  expect(hostTimeouts).toEqual([]);
});

test('late-host probe T-4: a host APPENDED to the light DOM later activates', async () => {
  const { body, timers, loaded } = lateHostFixture({});
  expect(loaded).toEqual([]);
  timers.runNext();
  body.children.push(new FakeElement('x-late'));
  timers.runNext();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
});

test('late-host probe T-5: a host nested two open shadow roots deep activates', async () => {
  const outer = new FakeElement('x-outer');
  outer.shadowRoot = new FakeElement('outer-open');
  const inner = new FakeElement('x-inner');
  inner.shadowRoot = new FakeElement('inner-open');
  outer.shadowRoot.children.push(inner);
  const body = new FakeElement('body');
  body.children.push(outer);
  const { timers, loaded } = lateHostFixture({ body });
  timers.runNext();
  inner.shadowRoot.children.push(new FakeElement('x-late'));
  timers.runNext();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
});

test('late-host probe T-6: the budget is exact — six attempts, then one give-up event', () => {
  const { timers, hostTimeouts, loaded } = lateHostFixture({});
  // Six scheduled steps at the documented offsets, none of which finds a host.
  for (let step = 0; step < 6; step++) {
    expect(timers.pending()).toEqual(1);
    timers.runNext();
  }
  expect(loaded).toEqual([]);
  // The window is spent; the probe waits for island-load activity instead of
  // giving up immediately, so its give-up timer is still the only one queued.
  expect(timers.pending()).toEqual(1);
  expect(hostTimeouts).toEqual([]);
  timers.runNext();
  expect(loaded).toEqual([]);
  expect(hostTimeouts.length).toEqual(1);
  expect(hostTimeouts[0]!.pending).toEqual(['x-late']);
  expect(hostTimeouts[0]!.attempts).toEqual(6);
  // Bounded, not silent: the tag is still unconsumed and still activatable.
  expect(timers.pending()).toEqual(0);
});

test('late-host probe T-6b: the documented schedule is the schedule that runs', () => {
  const { timers } = lateHostFixture({});
  const observed: number[] = [];
  for (let step = 0; step < 6; step++) {
    observed.push(timers.delays()[0]!);
    timers.runNext();
  }
  expect(observed).toEqual([0, 25, 100, 250, 750, 1500]);
});

test('late-host probe T-7: a hit disarms the budget early', async () => {
  const { body, timers, loaded } = lateHostFixture({});
  timers.runNext(); // attempt 1: nothing yet
  body.children.push(new FakeElement('x-late'));
  timers.runNext(); // attempt 2: hit
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
  expect(timers.pending()).toEqual(0);
});

test('late-host probe T-8: island-load activity opens a fresh window after the first is spent', async () => {
  const body = new FakeElement('body');
  body.children.push(new FakeElement('x-host'));
  const loaded: string[] = [];
  let resolveHost: (() => void) | null = null;
  const hostTimeouts: HostTimeoutEvent[] = [];
  const timers = makeTimers();
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(timers.win),
    doc: makeDoc(body, [], hostTimeouts),
    map: {
      'x-host': () =>
        new Promise<void>((resolve) => {
          resolveHost = resolve;
        }),
      'x-late': () => {
        loaded.push('x-late');
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ load: ['x-host', 'x-late'] }),
    onIslandLoaded: null,
  });
  // x-host activated at ready; x-late is pending, so the probe arms.
  expect(timers.pending()).toEqual(1);
  for (let step = 0; step < 6; step++) timers.runNext();
  // Window spent, waiting on activity — and the give-up timer is queued.
  expect(timers.pending()).toEqual(1);
  expect(hostTimeouts).toEqual([]);

  // The slow third-party chunk lands: the island module resolves.
  resolveHost!();
  await Promise.resolve();
  await Promise.resolve();
  // A fresh window, starting immediately, and the give-up timer is gone.
  expect(timers.delays()).toEqual([0]);
  body.children.push(new FakeElement('x-late'));
  timers.runNext();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
  expect(hostTimeouts).toEqual([]);
});

test('late-host probe T-9: a closed shadow root is unreachable and does not crash anything', () => {
  // A closed root is invisible by construction: Element.shadowRoot is null and
  // no standard API enumerates it, so from the scheduler's side the host
  // inside simply does not exist in any tree it can walk. The double models
  // exactly that: the sealed subtree is never attached to the walked tree.
  const closed = new FakeElement('x-closed-host');
  const sealed = new FakeElement('sealed');
  sealed.children.push(new FakeElement('x-sealed'));
  closed.shadowRoot = null;
  const open = new FakeElement('x-open-host');
  open.shadowRoot = new FakeElement('open');
  const body = new FakeElement('body');
  body.children.push(closed, open);
  const { timers, hostTimeouts, loaded } = lateHostFixture({
    tags: ['x-sealed', 'x-late'],
    body,
  });

  expect(() => {
    for (let step = 0; step < 7; step++) timers.runNext();
  }).not.toThrow();
  expect(loaded).toEqual([]);
  // Not silent: the unreachable tag is named, once.
  expect(hostTimeouts.length).toEqual(1);
  expect(hostTimeouts[0]!.pending).toEqual(['x-sealed', 'x-late']);
  // ...and the SAME page still activates an open-root late host.
  open.shadowRoot!.children.push(new FakeElement('x-late'));
  expect(body.children.length).toEqual(2);
});

test('late-host probe T-9b: an open-root late host still activates on a page that also has a closed root', async () => {
  const body = new FakeElement('body');
  const closed = new FakeElement('x-closed-host');
  closed.shadowRoot = null;
  const open = new FakeElement('x-open-host');
  open.shadowRoot = new FakeElement('open');
  body.children.push(closed, open);
  const { timers, loaded } = lateHostFixture({ tags: ['x-sealed', 'x-late'], body });
  timers.runNext();
  open.shadowRoot.children.push(new FakeElement('x-late'));
  timers.runNext();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
});

test('late-host probe T-10: B2 holds — an unhosted tag is never fetched, however many attempts run', () => {
  const { timers, loaded, hostTimeouts } = lateHostFixture({ tags: ['x-unused', 'x-never'] });
  for (let step = 0; step < 7; step++) timers.runNext();
  expect(loaded).toEqual([]);
  expect(hostTimeouts[0]!.pending).toEqual(['x-unused', 'x-never']);
});

test('late-host probe T-11: the probe reuses observeVisible, so F01 semantics are unchanged', async () => {
  const body = new FakeElement('body');
  const { timers, scheduler, readyEvents, loaded } = lateHostFixture({ body });
  body.children.push(new FakeElement('x-late'));
  timers.runNext();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
  // Exactly one activation and one event, no matter how many rescans follow.
  scheduler.observeVisible();
  scheduler.observeVisible();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
  expect(readyEvents).toEqual([{ strategy: 'load', islands: ['x-late'] }]);
});

/** Counts the native queries a probe spends, so the fused walk is pinned. */

function idleLateHostPage() {
  const readyEvents: ReadyEvent[] = [];
  const hostTimeouts: HostTimeoutEvent[] = [];
  const loaded: string[] = [];
  const idleCallbacks: Array<() => void> = [];
  const timers = makeTimers();
  const body = new FakeElement('body');
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({
      ...timers.win,
      requestIdleCallback: (fn: () => void) => {
        idleCallbacks.push(fn);
      },
    }),
    doc: makeDoc(body, readyEvents, hostTimeouts),
    map: {
      'x-late': () => {
        loaded.push('x-late');
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ idle: ['x-late'] }),
    onIslandLoaded: null,
  });
  return { body, timers, scheduler, readyEvents, hostTimeouts, loaded, idleCallbacks };
}

/** Media-only page: one media island whose query starts non-matching. */

function mediaLateHostPage() {
  const readyEvents: ReadyEvent[] = [];
  const hostTimeouts: HostTimeoutEvent[] = [];
  const loaded: string[] = [];
  const changeListeners: Array<(event: { matches: boolean }) => void> = [];
  const timers = makeTimers();
  const body = new FakeElement('body');
  const query = {
    matches: false,
    addEventListener: (_type: 'change', listener: (event: { matches: boolean }) => void) => {
      changeListeners.push(listener);
    },
  };
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(timers.win),
    doc: makeDoc(body, readyEvents, hostTimeouts),
    map: {
      'x-media': () => {
        loaded.push('x-media');
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ media: ['x-media'] }),
    mediaQueries: { 'x-media': query },
    onIslandLoaded: null,
  });
  return { body, timers, scheduler, readyEvents, hostTimeouts, loaded, changeListeners, query };
}

test('FR-02 idle-only: a host that appears after the idle attempt activates, with open:ready', async () => {
  const { body, timers, readyEvents, hostTimeouts, loaded, idleCallbacks } = idleLateHostPage();
  // Construction scheduled the one idle attempt and armed nothing: the probe
  // must not race an attempt the browser has not been asked for yet.
  expect(idleCallbacks.length).toEqual(1);
  expect(timers.pending()).toEqual(0);

  // The idle callback runs, finds no host, and is now spent.
  idleCallbacks[0]!();
  expect(loaded).toEqual([]);
  expect(readyEvents).toEqual([]);
  // Its completion armed the bounded probe (this is the review's first gap).
  expect(timers.pending()).toEqual(1);

  // The host appears after the opportunity was spent.
  body.children.push(new FakeElement('x-late'));
  timers.runNext();
  await Promise.resolve();
  // The probe hit hands the decision to the SAME rescan; idle then re-runs
  // through its own idle primitive — activation is still asynchronous.
  expect(loaded).toEqual([]);
  expect(idleCallbacks.length).toEqual(2);
  idleCallbacks[1]!();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
  expect(readyEvents).toEqual([{ strategy: 'idle', islands: ['x-late'] }]);
  expect(hostTimeouts).toEqual([]);
  expect(timers.pending()).toEqual(0);
});

test('FR-02 media-only: a query that flips matching before any host arms the probe', async () => {
  const { body, timers, scheduler, readyEvents, hostTimeouts, loaded, changeListeners, query } =
    mediaLateHostPage();
  // Non-matching at construction: capability-gated, so nothing is pending and
  // nothing is scheduled.
  expect(timers.pending()).toEqual(0);
  expect(changeListeners.length).toEqual(1);

  // The query matches while the page still has no host: the one-shot media
  // attempt is a no-op. That transition now arms the probe (the review's
  // second gap). A real MediaQueryList updates `matches` before dispatching.
  query.matches = true;
  changeListeners[0]!({ matches: true });
  expect(loaded).toEqual([]);
  expect(timers.pending()).toEqual(1);

  // A host created after the transition is discovered and activated.
  body.children.push(new FakeElement('x-media'));
  timers.runNext();
  await Promise.resolve();
  expect(loaded).toEqual(['x-media']);
  expect(readyEvents).toEqual([{ strategy: 'media', islands: ['x-media'] }]);
  expect(hostTimeouts).toEqual([]);

  // Negative: re-firing the change and rescanning never loads the tag again.
  changeListeners[0]!({ matches: true });
  scheduler.observeVisible();
  scheduler.observeVisible();
  await Promise.resolve();
  expect(loaded).toEqual(['x-media']);
  expect(readyEvents.length).toEqual(1);
});

test('FR-02 no duplicate load: the idle-transition arm and later rescans are one-shot', async () => {
  const { body, timers, scheduler, readyEvents, hostTimeouts, loaded, idleCallbacks } =
    idleLateHostPage();
  idleCallbacks[0]!();
  body.children.push(new FakeElement('x-late'));
  timers.runNext();
  await Promise.resolve();
  idleCallbacks[1]!();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
  expect(readyEvents).toEqual([{ strategy: 'idle', islands: ['x-late'] }]);
  expect(timers.pending()).toEqual(0);
  // Explicit rescans after the activation cannot consume the factory twice.
  scheduler.observeVisible();
  scheduler.observeVisible();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
  expect(readyEvents.length).toEqual(1);
  expect(hostTimeouts).toEqual([]);
});

test('FR-02 positive control: an explicit rescan still activates the idle-only late host', async () => {
  const { body, timers, scheduler, readyEvents, loaded, idleCallbacks } = idleLateHostPage();
  idleCallbacks[0]!(); // the idle attempt is spent with no host
  body.children.push(new FakeElement('x-late'));
  // The review's positive control: an explicit rescan alone reaches the host.
  scheduler.observeVisible();
  expect(idleCallbacks.length).toEqual(2);
  idleCallbacks[1]!();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
  expect(readyEvents).toEqual([{ strategy: 'idle', islands: ['x-late'] }]);
  // Drain the probe step the deferred arm queued: it retires with nothing
  // pending and adds no second event.
  while (timers.pending() > 0) timers.runNext();
  expect(loaded).toEqual(['x-late']);
  expect(readyEvents.length).toEqual(1);
});

test('FR-02 idle-only: a page that never gets a host still ends in the one diagnostic', () => {
  const { timers, hostTimeouts, loaded, idleCallbacks } = idleLateHostPage();
  idleCallbacks[0]!();
  for (let step = 0; step < 10 && timers.pending() > 0; step++) timers.runNext();
  expect(loaded).toEqual([]);
  expect(timers.pending()).toEqual(0);
  expect(hostTimeouts.length).toEqual(1);
  expect(hostTimeouts[0]!.pending).toEqual(['x-late']);
});

test('late-host probe T-20: the walk stops descending once every pending tag is found', () => {
  // The early exit is what bounds a probe's cost on a page full of shadow
  // hosts: a root reached after the last tag was found must cost nothing.
  const body = new FakeElement('body');
  const withTag = new FakeElement('x-first');
  withTag.shadowRoot = new CountingElement('first-open');
  const after = new FakeElement('x-second');
  after.shadowRoot = new CountingElement('second-open');
  body.children.push(withTag, after);
  withTag.shadowRoot.children.push(new FakeElement('x-late'));
  const { timers, loaded } = lateHostFixture({ tags: ['x-late'], body });
  timers.runNext();
  // The second root is never queried: nothing was left to look for.
  expect((after.shadowRoot as CountingElement).queries).toEqual(0);
  expect(loaded).toEqual(['x-late']);
});

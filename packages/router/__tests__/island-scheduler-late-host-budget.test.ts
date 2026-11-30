// Island-scheduler late-host budget: the attempt budget/timer/cap rows (exact
// schedule, windows, absolute clock and continuation entries).
import { expect, test } from 'vitest';
import { createIslandScheduler } from '../src/vite/internal/ssg/island-scheduler.ts';
import {
  CountingElement,
  FakeElement,
  STRATEGIES,
  lateHostFixture,
  makeDoc,
  makeTimers,
  makeWin,
} from './island-scheduler-testlib.ts';
import type { HostTimeoutEvent, ReadyEvent } from './island-scheduler-testlib.ts';

test('late-host probe T-12: one attempt costs two queries regardless of how many tags are pending', () => {
  const body = new CountingElement('body');
  body.children.push(new FakeElement('x-shell'));
  const { timers } = lateHostFixture({ tags: ['x-a', 'x-b', 'x-c'], body });
  // The ready-time gate asks per tag — two queries (the tag, then '*') each.
  const readyCost = body.queries;
  expect(readyCost).toEqual(6);
  timers.runNext();
  // The probe's fused walk answers all three pending tags in one pass: the
  // tag selector list, then the '*' list for the shadow descent.
  expect(body.queries - readyCost).toEqual(2);
  timers.runNext();
  expect(body.queries - readyCost).toEqual(4);
});

test('late-host probe T-13: a host with no timer, and a timer that throws, both stay contained', () => {
  const hostTimeouts: HostTimeoutEvent[] = [];
  const loaded: string[] = [];
  const map = {
    'x-late': () => {
      loaded.push('x-late');
      return Promise.resolve();
    },
  };
  // A window whose setTimeout never calls back: the probe simply never runs.
  const silent = makeWin({
    setTimeout: () => 0,
    clearTimeout: () => {},
    Date: { now: () => 0 },
  });
  expect(() =>
    createIslandScheduler({
      log: { warn: () => {} },
      idleFallbackTimeoutMs: 25,
      win: silent,
      doc: makeDoc(new FakeElement('body'), [], hostTimeouts),
      map,
      strategies: STRATEGIES({ load: ['x-late'] }),
      onIslandLoaded: null,
    }),
  ).not.toThrow();
  expect(loaded).toEqual([]);
  expect(hostTimeouts).toEqual([]);

  // A window that refuses to schedule at all: contained, nothing consumed.
  const refused = makeWin({
    setTimeout: () => {
      throw new Error('no timers here');
    },
    clearTimeout: () => {},
    Date: { now: () => 0 },
  });
  expect(() =>
    createIslandScheduler({
      log: { warn: () => {} },
      idleFallbackTimeoutMs: 25,
      win: refused,
      doc: makeDoc(new FakeElement('body'), [], hostTimeouts),
      map: {
        'x-late': () => {
          loaded.push('x-late');
          return Promise.resolve();
        },
      },
      strategies: STRATEGIES({ load: ['x-late'] }),
      onIslandLoaded: null,
    }),
  ).not.toThrow();
  expect(loaded).toEqual([]);
});

test('late-host probe T-14: after the budget is spent the probe never restarts', () => {
  const { timers, scheduler, hostTimeouts } = lateHostFixture({});
  for (let step = 0; step < 7; step++) timers.runNext();
  expect(hostTimeouts.length).toEqual(1);
  expect(timers.pending()).toEqual(0);
  scheduler.observeVisible();
  scheduler.observeVisible();
  expect(timers.pending()).toEqual(0);
  expect(hostTimeouts.length).toEqual(1);
});

test('late-host probe T-15: idle keeps its own deferred chain and is not probed twice', () => {
  const readyEvents: ReadyEvent[] = [];
  const hostTimeouts: HostTimeoutEvent[] = [];
  const idleCallbacks: (() => void)[] = [];
  const body = new FakeElement('body');
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    // No idle primitive: the idle chain falls back to the injected timeout.
    win: makeWin({
      setTimeout: (fn: () => void) => {
        idleCallbacks.push(fn);
        return 0;
      },
    }),
    doc: makeDoc(body, readyEvents, hostTimeouts),
    map: { 'x-idle': () => Promise.resolve() },
    strategies: STRATEGIES({ idle: ['x-idle'] }),
    onIslandLoaded: null,
  });
  // The idle attempt is outstanding, so the probe does not arm a second
  // deferred step for the same tag.
  expect(idleCallbacks.length).toEqual(1);
  expect(hostTimeouts).toEqual([]);
  idleCallbacks[0]!();
  expect(hostTimeouts).toEqual([]);
});

/**
 * A page that can renew the probe's window on demand: two hosted islands whose
 * factories are held open (so their resolution — the activity signal — can be
 * delivered whenever a test wants) plus one island with no host at all.
 */

function renewingFixture() {
  const body = new FakeElement('body');
  body.children.push(new FakeElement('x-host-a'), new FakeElement('x-host-b'));
  const resolvers: Record<string, () => void> = {};
  const hostTimeouts: HostTimeoutEvent[] = [];
  const timers = makeTimers();
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(timers.win),
    doc: makeDoc(body, [], hostTimeouts),
    map: {
      'x-host-a': () =>
        new Promise<void>((resolve) => {
          resolvers['x-host-a'] = resolve;
        }),
      'x-host-b': () =>
        new Promise<void>((resolve) => {
          resolvers['x-host-b'] = resolve;
        }),
      'x-late': () => Promise.resolve(),
    },
    strategies: STRATEGIES({ load: ['x-host-a', 'x-host-b', 'x-late'] }),
    onIslandLoaded: null,
  });
  return { body, timers, scheduler, hostTimeouts, resume: (tag: string) => resolvers[tag]!() };
}

/** Spend one whole window: six attempts, then the give-up timer is queued. */

function spendWindow(timers: ReturnType<typeof makeTimers>) {
  for (let step = 0; step < 6; step++) timers.runNext();
}

test('late-host probe T-16: a duplicated host in a second root is not re-counted, and a spent root is skipped', async () => {
  const body = new FakeElement('body');
  const first = new FakeElement('x-a');
  first.shadowRoot = new FakeElement('a-open');
  const second = new FakeElement('x-b');
  second.shadowRoot = new FakeElement('b-open');
  body.children.push(first, second);
  // The same island tag is instantiated inside both third-party shadow roots.
  first.shadowRoot.children.push(new FakeElement('x-late'));
  second.shadowRoot.children.push(new FakeElement('x-late'));
  const { timers, loaded } = lateHostFixture({ tags: ['x-late', 'x-absent'], body });

  timers.runNext();
  await Promise.resolve();
  // Two hosts, one definition: the second sighting is not a second activation.
  expect(loaded).toEqual(['x-late']);
});

test('late-host probe T-17: a morph that activates the last pending tag ends the probe with no spent attempt', async () => {
  const body = new FakeElement('body');
  const { timers, scheduler, loaded, hostTimeouts } = lateHostFixture({ body });
  timers.runNext(); // attempt 1 finds nothing and queues attempt 2
  expect(timers.pending()).toEqual(1);
  // The host arrives through a morph instead, and that rescan activates it.
  body.children.push(new FakeElement('x-late'));
  scheduler.observeVisible();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
  // Attempt 2 now finds nothing pending and retires without spending a step.
  timers.runNext();
  expect(timers.pending()).toEqual(0);
  expect(hostTimeouts).toEqual([]);
});

test('late-host probe T-18: three windows is the cap, and the absolute clock ends it too', async () => {
  const capped = renewingFixture();
  spendWindow(capped.timers);
  expect(capped.timers.pending()).toEqual(1);
  for (const host of ['x-host-a', 'x-host-b']) {
    capped.resume(host);
    await Promise.resolve();
    await Promise.resolve();
    expect(capped.timers.delays()).toEqual([0]);
    spendWindow(capped.timers);
  }
  // Third window spent: the window count is the binding cap.
  expect(capped.hostTimeouts.length).toEqual(1);
  expect(capped.hostTimeouts[0]!.pending).toEqual(['x-late']);
  expect(capped.timers.pending()).toEqual(0);

  // A slow page can also reach the absolute wall-clock cap with windows left:
  // the clock is the second, independent bound.
  const clocked = renewingFixture();
  spendWindow(clocked.timers);
  clocked.timers.advance(9000);
  clocked.resume('x-host-a');
  await Promise.resolve();
  await Promise.resolve();
  spendWindow(clocked.timers);
  expect(clocked.hostTimeouts.length).toEqual(1);
  expect(clocked.hostTimeouts[0]!.elapsedMs >= 9000).toEqual(true);
});

// FR-03 (PR #1611 review): the 9000 ms cap is a hard ENTRY gate, not a bound
// applied after a DOM scan. A page suspended or throttled past it must give up
// without walking the tree or activating a host that appeared meanwhile.

test('late-host probe T-18b: a probe entry past the absolute cap never scans or activates', async () => {
  const body = new CountingElement('body');
  const { timers, readyEvents, hostTimeouts, loaded } = lateHostFixture({ body });
  // The first probe step was queued inside the budget but has not run yet:
  // exactly the suspended-page shape the review reproduced.
  expect(timers.pending()).toEqual(1);
  const queriesBefore = body.queries;
  timers.advance(10_000);
  // The late host arrives while the page is suspended — the frozen step must
  // not discover it.
  body.children.push(new FakeElement('x-late'));
  timers.runNext();
  await Promise.resolve();
  expect(loaded).toEqual([]);
  expect(readyEvents).toEqual([]);
  // No fused walk ran: the entry gate retired the chain before collectHosts.
  expect(body.queries).toEqual(queriesBefore);
  expect(hostTimeouts.length).toEqual(1);
  expect(hostTimeouts[0]!.pending).toEqual(['x-late']);
  expect(hostTimeouts[0]!.elapsedMs >= 9000).toEqual(true);
  expect(timers.pending()).toEqual(0);
});

test('late-host probe T-18c: the last permitted moment before the cap still activates a late host', async () => {
  const body = new FakeElement('body');
  const { timers, readyEvents, hostTimeouts, loaded } = lateHostFixture({ body });
  // One millisecond inside the absolute budget: the probe still runs.
  timers.advance(8_999);
  body.children.push(new FakeElement('x-late'));
  timers.runNext();
  await Promise.resolve();
  expect(loaded).toEqual(['x-late']);
  expect(readyEvents).toEqual([{ strategy: 'load', islands: ['x-late'] }]);
  expect(hostTimeouts).toEqual([]);
});

test('late-host probe T-18d: a suspend/throttle resume past the cap retires at every continuation entry', async () => {
  // (a) The awaiting give-up timer fires after the page resumes. The probe
  // entry behind that timer must not run its DOM scan or activate the host.
  const timerResumed = renewingFixture();
  spendWindow(timerResumed.timers);
  expect(timerResumed.timers.pending()).toEqual(1);
  timerResumed.timers.advance(10_000);
  timerResumed.body.children.push(new FakeElement('x-late'));
  timerResumed.timers.runNext();
  await Promise.resolve();
  expect(timerResumed.hostTimeouts.length).toEqual(1);
  expect(timerResumed.hostTimeouts[0]!.elapsedMs >= 9000).toEqual(true);
  expect(timerResumed.timers.pending()).toEqual(0);

  // (b) Island-load activity delivered after the resume is a continuation
  // entry too: it must not reopen a window, queue a timer, or scan.
  const activityResumed = renewingFixture();
  spendWindow(activityResumed.timers);
  activityResumed.timers.advance(10_000);
  activityResumed.resume('x-host-a');
  await Promise.resolve();
  await Promise.resolve();
  expect(activityResumed.timers.pending()).toEqual(0);
  expect(activityResumed.hostTimeouts.length).toEqual(1);
  expect(activityResumed.hostTimeouts[0]!.pending).toEqual(['x-late']);
  expect(activityResumed.hostTimeouts[0]!.elapsedMs >= 9000).toEqual(true);
});

test('late-host probe T-19: a morph during the wait leaves nothing stranded, so nothing is reported', async () => {
  const fixture = renewingFixture();
  spendWindow(fixture.timers);
  expect(fixture.timers.pending()).toEqual(1); // the give-up timer
  // The host arrives through a morph while the probe waits out the window.
  fixture.body.children.push(new FakeElement('x-late'));
  fixture.scheduler.observeVisible();
  await Promise.resolve();
  // The give-up timer fires with an empty pending set: no diagnostic.
  fixture.timers.runNext();
  expect(fixture.hostTimeouts).toEqual([]);
});

// ─── FR-02 (PR #1611 review): idle/media transitions arm the late-host probe ───
//
// Before this fix a page declaring only idle islands (the default strategy) or
// only media islands never armed the probe: pendingTags() excluded the idle tag
// while its callback was outstanding, and a non-matching media query was
// filtered out at construction — and neither transition that followed had an
// arm. A host created after that transition was never discovered. These tests
// reproduce both review scenarios DOM-free, plus a positive rescan control and
// a no-duplicate-load negative.

/** Idle-only page: one idle island, no host; the test owns the idle callback. */

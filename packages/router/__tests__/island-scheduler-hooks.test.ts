// Island-scheduler hooks: #584 onIslandLoaded/deferred-rescan and #1039 detached
// visible-island release.
import { expect, test } from 'vitest';
import { createIslandScheduler } from '../src/vite/internal/ssg/island-scheduler.ts';
import {
  FakeElement,
  STRATEGIES,
  makeObservers,
  makeDoc,
  makeWin,
  mapWith,
  treeWithTags,
} from './island-scheduler-testlib.ts';
import type { ReadyEvent } from './island-scheduler-testlib.ts';

test('#584 onIslandLoaded runs (macrotask-deferred) after an island module resolves', async () => {
  const calls: string[] = [];
  const timeouts: (() => void)[] = [];
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({ setTimeout: (fn: () => void) => timeouts.push(fn) }),
    doc: makeDoc(treeWithTags('x-load'), []),
    map: {
      'x-load': () =>
        Promise.resolve().then(() => {
          calls.push('import');
        }),
    },
    strategies: STRATEGIES({ load: ['x-load'] }),
    onIslandLoaded: () => calls.push('rescan'),
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(calls).toEqual(['import']);
  expect(timeouts.length).toEqual(1);
  timeouts[0]();
  expect(calls).toEqual(['import', 'rescan']);
});

test('#1039 detached visible island is released and a reinsert gets a fresh observer', () => {
  const readyEvents: ReadyEvent[] = [];
  const { FakeIO, observed, disconnected } = makeObservers();

  const page = new FakeElement('body');
  const island = new FakeElement('x-vis') as FakeElement & { isConnected?: boolean };
  page.children.push(island);

  let loaded = 0;
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({ IntersectionObserver: FakeIO }),
    doc: makeDoc(page, readyEvents),
    map: {
      'x-vis': () => {
        loaded++;
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ visible: ['x-vis'] }),
    onIslandLoaded: null,
  });
  expect(observed).toEqual([island]);
  expect(FakeIO.instances.length).toEqual(1);

  // Release the detached island even if a notification is still queued.
  island.isConnected = false;
  page.children.length = 0;
  scheduler.observeVisible();
  expect(disconnected.length).toEqual(1);
  expect(FakeIO.instances.length).toEqual(1);

  // Reinserted before intersection: a fresh observer is attached so the
  // island still loads when it scrolls into view.
  island.isConnected = true;
  page.children.push(island);
  scheduler.observeVisible();
  expect(FakeIO.instances.length).toEqual(2);
  expect(observed).toEqual([island, island]);
  FakeIO.instances[0].fire([{ target: island, isIntersecting: true }]);
  expect(loaded).toEqual(0);
  FakeIO.instances[1].intersect();
  expect(loaded).toEqual(1);
  expect(readyEvents).toEqual([{ strategy: 'visible', islands: ['x-vis'] }]);
});

// ─── B2 page scope: an island no page host reaches is never fetched ────
//
// The build records the per-page island set; the runtime form of that fact is
// this activation gate. Without it an `idle`/`load`/`only` bucket imported
// EVERY declared island chunk on EVERY page — which also dragged the shared
// element runtime into pages whose island manifest is empty.

test('#584 the deferred post-load rescan re-checks the hook before calling it', async () => {
  const calls: string[] = [];
  const timeouts: Array<() => void> = [];
  const deps = {
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({
      setTimeout: (fn: () => void) => {
        timeouts.push(fn);
        return 1;
      },
    }),
    doc: makeDoc(treeWithTags('x-load'), []),
    map: mapWith(['x-load']),
    strategies: STRATEGIES({ load: ['x-load'] }),
    onIslandLoaded: () => calls.push('rescan'),
  };
  createIslandScheduler(deps as unknown as Parameters<typeof createIslandScheduler>[0]);
  await Promise.resolve();
  await Promise.resolve();
  expect(timeouts.length).toEqual(1);
  // The enhance layer can be torn down between scheduling and the macrotask;
  // the deferred callback must then call nothing.
  deps.onIslandLoaded = null as unknown as () => void;
  timeouts[0]!();
  expect(calls).toEqual([]);
});

test('#1039 an observed double without isConnected is kept and not re-observed', () => {
  const { FakeIO, observed } = makeObservers();
  const body = treeWithTags('x-vis');
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({ IntersectionObserver: FakeIO }),
    doc: makeDoc(body, []),
    map: mapWith(['x-vis']),
    strategies: STRATEGIES({ visible: ['x-vis'] }),
    onIslandLoaded: null,
  });
  expect(observed.length).toEqual(1);
  // A non-DOM double has no isConnected; it must not be released as detached,
  // and the already-observed element must not get a second observer.
  scheduler.observeVisible();
  expect(observed.length).toEqual(1);
});

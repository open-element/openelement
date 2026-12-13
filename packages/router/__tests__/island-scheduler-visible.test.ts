// Island-scheduler visible strategy: the #606 deep/shadow-root-aware visible scan
// and the ready-time DOMContentLoaded wait.
import { expect, test, vi } from 'vitest';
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

test('#606 visible scheduling finds islands inside shadow roots (deep query)', () => {
  const readyEvents: ReadyEvent[] = [];
  const { FakeIO, observed } = makeObservers();

  // <body> -> <x-page shadow> -> <x-vis>: a light-DOM querySelectorAll never
  // sees x-vis (#562); the scheduler must descend into shadow roots.
  const page = new FakeElement('body');
  const host = new FakeElement('x-page');
  const shadow = new FakeElement('shadow');
  const island = new FakeElement('x-vis');
  shadow.children.push(island);
  host.shadowRoot = shadow;
  page.children.push(host);

  let loaded = 0;
  createIslandScheduler({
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
  expect(loaded).toEqual(0);
  FakeIO.instances[0].intersect();
  expect(loaded).toEqual(1);
  expect(readyEvents).toEqual([{ strategy: 'visible', islands: ['x-vis'] }]);
});

test('visible tags share one shadow search per open root and activate independently in nested hosts', () => {
  const body = new FakeElement('body');
  const outer = new FakeElement('shadow');
  const inner = new FakeElement('shadow');
  const page = new FakeElement('x-page');
  const panel = new FakeElement('x-panel');
  const card = new FakeElement('x-card.2');
  body.children.push(page);
  page.shadowRoot = outer;
  outer.children.push(panel);
  panel.shadowRoot = inner;
  inner.children.push(card);

  const roots = [body, outer, inner].map((root) => vi.spyOn(root, 'querySelectorAll'));
  const shadowSearches = () =>
    roots.map((query) => query.mock.calls.filter(([selector]) => selector === '*').length);
  const visible = ['x-card.2', 'x-panel'];
  const ready: ReadyEvent[] = [];
  const { FakeIO, observed } = makeObservers();
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({ IntersectionObserver: FakeIO, setTimeout: () => 0 }),
    doc: makeDoc(body, ready),
    map: mapWith(visible),
    strategies: STRATEGIES({ visible }),
    onIslandLoaded: null,
  });
  expect(shadowSearches()).toEqual([1, 1, 1]);
  expect(roots.map((query) => query.mock.calls.length)).toEqual([2, 2, 2]);
  expect(roots[0]).toHaveBeenCalledWith('x-card\\.2,x-panel');
  expect(observed).toEqual([card, panel]);
  FakeIO.instances[1].intersect();
  expect(ready).toEqual([{ strategy: 'visible', islands: ['x-panel'] }]);

  const late = new FakeElement('x-card.2');
  inner.children.push(late);
  scheduler.observeVisible();
  expect(observed).toEqual([card, panel, late]);
  expect(FakeIO.instances).toHaveLength(2);
  FakeIO.instances[0].fire([{ target: late, isIntersecting: true }]);
  expect(ready).toEqual([
    { strategy: 'visible', islands: ['x-panel'] },
    { strategy: 'visible', islands: ['x-card.2'] },
  ]);
  const consumed = shadowSearches();
  scheduler.observeVisible();
  expect(shadowSearches()).toEqual(consumed);
});

test('#606 visible without IntersectionObserver loads every visible tag', () => {
  const readyEvents: ReadyEvent[] = [];
  const loaded: string[] = [];
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(), // no IntersectionObserver
    doc: makeDoc(treeWithTags('x-vis'), readyEvents),
    map: {
      'x-vis': () => {
        loaded.push('x-vis');
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ visible: ['x-vis'] }),
    onIslandLoaded: null,
  });
  expect(loaded).toEqual(['x-vis']);
  expect(readyEvents).toEqual([{ strategy: 'visible', islands: ['x-vis'] }]);
});

test('the ready-time visible scan waits for DOMContentLoaded on a loading document', () => {
  const { FakeIO, observed } = makeObservers();
  const body = treeWithTags('x-vis');
  const listeners: Array<() => void> = [];
  const doc = {
    readyState: 'loading',
    addEventListener: (type: string, fn: () => void) => {
      if (type === 'DOMContentLoaded') listeners.push(fn);
    },
    dispatchEvent: () => true,
    querySelectorAll: (selector: string) => body.querySelectorAll(selector),
  } as unknown as Document;
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({ IntersectionObserver: FakeIO }),
    doc,
    map: mapWith(['x-vis']),
    strategies: STRATEGIES({ visible: ['x-vis'] }),
    onIslandLoaded: null,
  });
  expect(observed).toEqual([]);
  expect(listeners.length).toEqual(1);
  listeners[0]!();
  expect(observed.length).toEqual(1);
});

test('#606 an intersection batch filters non-intersecting entries and a host removed before the callback starts no load', () => {
  const readyEvents: ReadyEvent[] = [];
  let loaded = 0;
  const { FakeIO } = makeObservers();
  const body = treeWithTags('x-vis');
  const target = body.children[0];
  createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({ IntersectionObserver: FakeIO }),
    doc: makeDoc(body, readyEvents),
    map: {
      'x-vis': () => {
        loaded += 1;
        return Promise.resolve();
      },
    },
    strategies: STRATEGIES({ visible: ['x-vis'] }),
    onIslandLoaded: null,
  });
  // Non-intersecting entries are ignored; the intersecting one loads once.
  FakeIO.instances[0].fire([{ target, isIntersecting: false }]);
  expect(loaded).toEqual(0);
  expect(readyEvents).toEqual([]);
  // The page scope gate re-runs at activation: a host removed between observe
  // and intersection is no longer a host, so the tag keeps its factory.
  body.children.length = 0;
  FakeIO.instances[0].fire([{ target, isIntersecting: true }]);
  expect(loaded).toEqual(0);
  expect(readyEvents).toEqual([]);
});

test('visible hosts share one observer and only current intersections consume the tag', () => {
  const ready: ReadyEvent[] = [];
  const body = treeWithTags('x-vis', 'x-vis');
  const [removed, sibling] = body.children;
  const replacement = new FakeElement('x-vis');
  const { FakeIO, disconnected, observed } = makeObservers();
  const map = mapWith(['x-vis']);
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin({ IntersectionObserver: FakeIO }),
    doc: makeDoc(body, ready),
    map,
    strategies: STRATEGIES({ visible: ['x-vis'] }),
    onIslandLoaded: null,
  });
  expect(FakeIO.instances).toHaveLength(1);
  const original = FakeIO.instances[0];
  const stale = { target: removed, isIntersecting: true };
  body.children[0] = replacement;
  Object.assign(removed, { isConnected: false });
  original.fire([stale, { target: sibling, isIntersecting: false }]);
  expect(ready).toEqual([]);
  scheduler.observeVisible();
  original.fire([stale]);
  expect(ready).toEqual([]);

  // Reinsert before an old batch is delivered, with a sibling still present.
  Object.assign(removed, { isConnected: true });
  body.children.push(removed);
  scheduler.observeVisible();
  original.fire([stale]);
  expect(ready).toEqual([]);
  expect(map['x-vis']).toBeTypeOf('function');
  expect(disconnected).toEqual([original]);
  expect(FakeIO.instances).toHaveLength(2);
  const current = FakeIO.instances[1];
  expect([...current.active]).toEqual([replacement, sibling, removed]);
  expect(observed).toEqual([removed, sibling, replacement, sibling, removed]);

  current.fire([
    { target: replacement, isIntersecting: false },
    { target: sibling, isIntersecting: true },
  ]);
  expect(ready).toEqual([{ strategy: 'visible', islands: ['x-vis'] }]);
  expect(current.active.size).toBe(0);
  expect(disconnected).toEqual([original, current]);
});

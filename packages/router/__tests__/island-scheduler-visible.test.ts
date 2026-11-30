// Island-scheduler visible strategy: the #606 deep/shadow-root-aware visible scan
// and the ready-time DOMContentLoaded wait.
import { expect, test } from 'vitest';
import { createIslandScheduler } from '../src/vite/internal/ssg/island-scheduler.ts';
import { STRATEGIES, makeDoc, makeWin, mapWith, treeWithTags } from './island-scheduler-testlib.ts';
import type { ReadyEvent } from './island-scheduler-testlib.ts';

test('#606 visible scheduling finds islands inside shadow roots (deep query)', () => {
  const readyEvents: ReadyEvent[] = [];
  const observed: FakeElement[] = [];
  class FakeIO {
    static instances: FakeIO[] = [];
    cb: (entries: { isIntersecting: boolean }[]) => void;
    constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
      this.cb = cb;
      FakeIO.instances.push(this);
    }
    observe(el: FakeElement): void {
      observed.push(el);
    }
    disconnect(): void {}
    intersect(): void {
      this.cb([{ isIntersecting: true }]);
    }
  }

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
  const observed: FakeElement[] = [];
  class FakeIO {
    cb: (entries: { isIntersecting: boolean }[]) => void;
    constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
      this.cb = cb;
    }
    observe(el: FakeElement): void {
      observed.push(el);
    }
    disconnect(): void {
      this.cb([]);
    }
  }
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
  class FakeIO {
    static instances: FakeIO[] = [];
    cb: (entries: { isIntersecting: boolean }[]) => void;
    constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
      this.cb = cb;
      FakeIO.instances.push(this);
    }
    observe(): void {}
    disconnect(): void {}
    fire(entries: { isIntersecting: boolean }[]): void {
      this.cb(entries);
    }
  }
  const body = treeWithTags('x-vis');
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
  FakeIO.instances[0].fire([{ isIntersecting: false }]);
  expect(loaded).toEqual(0);
  expect(readyEvents).toEqual([]);
  // The page scope gate re-runs at activation: a host removed between observe
  // and intersection is no longer a host, so the tag keeps its factory.
  body.children.length = 0;
  FakeIO.instances[0].fire([{ isIntersecting: true }]);
  expect(loaded).toEqual(0);
  expect(readyEvents).toEqual([]);
});

import { FakeElement } from './island-scheduler-testlib.ts';

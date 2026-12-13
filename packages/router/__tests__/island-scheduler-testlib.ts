// Sibling-test helpers for the island-scheduler suites (ADR-0189 split): fake
// document/timers/window, tree + shadow-tree element builders, the strategy
// table and the late-host fixtures the scheduler concerns share. Not a test file.

import { createIslandScheduler } from '../src/vite/internal/ssg/island-scheduler.ts';

export type Win = Window & typeof globalThis;

export interface ReadyEvent {
  strategy: string;
  islands: readonly string[];
}

/** Minimal element tree with optional shadow roots for deep host discovery. */

export class FakeElement {
  tagName: string;
  children: FakeElement[] = [];
  shadowRoot: FakeElement | null = null;
  constructor(tagName: string) {
    this.tagName = tagName;
  }
  /** DOM parity for the late-host probe: the lowercased local name. */
  get localName(): string {
    return this.tagName.toLowerCase();
  }
  querySelectorAll(selector: string): FakeElement[] {
    // A tag selector LIST is one native query in the DOM; the double answers
    // it the same way so the probe's fused walk is exercised for real.
    const wanted = selector
      .split(',')
      .map((part) => part.trim().toLowerCase().replaceAll('\\.', '.'));
    const out: FakeElement[] = [];
    const walk = (el: FakeElement): void => {
      for (const child of el.children) {
        if (wanted.indexOf('*') !== -1 || wanted.indexOf(child.localName) !== -1) {
          out.push(child);
        }
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

export class CountingElement extends FakeElement {
  queries = 0;
  override querySelectorAll(selector: string): FakeElement[] {
    this.queries += 1;
    return super.querySelectorAll(selector);
  }
}

/** The probe's give-up signal, as a document-level consumer would see it. */

export interface HostTimeoutEvent {
  pending: readonly string[];
  attempts: number;
  elapsedMs: number;
}

export function makeDoc(
  root: FakeElement,
  readyEvents: ReadyEvent[],
  hostTimeouts: HostTimeoutEvent[] = [],
) {
  return {
    readyState: 'complete',
    addEventListener: () => {},
    dispatchEvent: (event: { type: string; detail: ReadyEvent | HostTimeoutEvent }) => {
      if (event.type === 'open:ready') readyEvents.push(event.detail as ReadyEvent);
      if (event.type === 'open:island-host-timeout') {
        hostTimeouts.push(event.detail as HostTimeoutEvent);
      }
      return true;
    },
    querySelectorAll: (selector: string) => root.querySelectorAll(selector),
  } as unknown as Document;
}

/**
 * A controllable timer queue plus clock for the late-host probe. The probe
 * reads only `win.setTimeout` / `win.clearTimeout` / `win.Date`, so driving it
 * needs no fake-timer library: `runNext` performs exactly one queued step and
 * advances the injected clock by the delay it waited.
 */

export function makeTimers() {
  const queue: { id: number; fn: () => void; delay: number }[] = [];
  let nextId = 1;
  let now = 0;
  return {
    win: {
      setTimeout: (fn: () => void, delay?: number) => {
        const id = nextId++;
        queue.push({ id, fn, delay: delay ?? 0 });
        return id;
      },
      clearTimeout: (id: number) => {
        const at = queue.findIndex((entry) => entry.id === id);
        if (at >= 0) queue.splice(at, 1);
      },
      Date: { now: () => now },
    },
    runNext: () => {
      const next = queue.shift();
      if (!next) return null;
      now += next.delay;
      next.fn();
      return next.delay;
    },
    /** Move the injected wall clock without running anything. */
    advance: (ms: number) => {
      now += ms;
    },
    pending: () => queue.length,
    delays: () => queue.map((entry) => entry.delay),
  };
}

type Entry = { target: FakeElement; isIntersecting: boolean };

export function makeObservers() {
  const observed: FakeElement[] = [];
  const disconnected: FakeIO[] = [];
  class FakeIO {
    static instances: FakeIO[] = [];
    active = new Set<FakeElement>();
    fire: (entries: Entry[]) => void;

    constructor(callback: (entries: Entry[]) => void) {
      this.fire = callback;
      FakeIO.instances.push(this);
    }
    observe(target: FakeElement): void {
      observed.push(target);
      this.active.add(target);
    }
    disconnect(): void {
      this.active.clear();
      disconnected.push(this);
    }
    intersect(): void {
      this.fire([...this.active].map((target) => ({ target, isIntersecting: true })));
    }
  }
  return { FakeIO, observed, disconnected };
}

export function makeWin(overrides: Partial<Record<string, unknown>> = {}): Win {
  return {
    setTimeout: (fn: () => void) => fn(),
    CustomEvent: class {
      type: string;
      detail: unknown;
      constructor(type: string, init: { detail: unknown }) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    ...overrides,
  } as unknown as Win;
}

export function mapWith(tags: string[]): Record<string, () => Promise<unknown>> {
  const map: Record<string, () => Promise<unknown>> = {};
  for (const tag of tags) map[tag] = () => Promise.resolve();
  return map;
}

/**
 * A fake document tree carrying one host element per named island tag — the
 * page scope the scheduler's activation decision reads (B2). Nesting a tag
 * inside another element's shadow root exercises the deep query (#562).
 */

export function treeWithTags(...tags: string[]): FakeElement {
  const body = new FakeElement('body');
  for (const tag of tags) body.children.push(new FakeElement(tag));
  return body;
}

/** The same tree with every host inside a child's shadow root. */

export function treeWithShadowTags(...tags: string[]): FakeElement {
  const body = new FakeElement('body');
  const host = new FakeElement('x-page');
  host.shadowRoot = new FakeElement('shadow');
  for (const tag of tags) host.shadowRoot.children.push(new FakeElement(tag));
  body.children.push(host);
  return body;
}

export const STRATEGIES = (
  overrides: Partial<{
    load: string[];
    idle: string[];
    visible: string[];
    media: string[];
    only: string[];
  }> = {},
) => ({
  load: overrides.load ?? [],
  idle: overrides.idle ?? [],
  visible: overrides.visible ?? [],
  media: overrides.media ?? [],
  only: overrides.only ?? [],
});

// B2 DEVIATION FROM THE LETTER OF #605, pinned deliberately.
//
// #605's letter, and this test's original name, was "EVERY non-empty strategy
// bucket fires open:ready as its loads are initiated" — the detail carried the
// DECLARED tag list and the event fired whenever the bucket was non-empty,
// whether or not this page could activate anything. B2's page-scope gate makes
// an activation decision a page-scope decision (an island a page has no host
// for is never fetched, the runtime form of the per-page island manifest), and
// that has the logical consequence this test names: a declared-but-unhosted
// bucket is now SILENT, and `detail.islands` is the ACTIVATED subset.
//
// This is a behaviour change for any consumer counting open:ready events per
// page rather than per activation, so it is pinned here as a change rather
// than left as a side effect of the gate. Keep it unless the owner rules
// otherwise — do not "restore" the declared-list event.

export type LateStrategy = 'load' | 'only' | 'visible' | 'idle' | 'media';

export interface LateHostRow {
  strategy: LateStrategy;
  importsBeforeMorph: number;
  factoryUnconsumedBeforeMorph: boolean;
  idleSchedulesBeforeMorph: number;
  importsAfterRescan: number;
  readyEventsAfterRescan: ReadyEvent[];
  importsAfterSecondRescan: number;
  readyEventsAfterSecondRescan: ReadyEvent[];
}

/** Run the five-strategy "no host → opportunity spent → morph → activate" scenario. */

export function runLateHostScenario(strategy: LateStrategy): LateHostRow {
  const tag = 'x-late';
  const readyEvents: ReadyEvent[] = [];
  let imports = 0;
  const body = new FakeElement('body');
  const idleCallbacks: (() => void)[] = [];
  let mediaListener: ((event: { matches: boolean }) => void) | null = null;

  const { FakeIO } = makeObservers();

  const win = makeWin({
    requestIdleCallback: (fn: () => void) => {
      idleCallbacks.push(fn);
    },
    ...(strategy === 'visible' ? { IntersectionObserver: FakeIO } : {}),
  });
  const map: Record<string, (() => Promise<unknown>) | null> = {
    [tag]: () => {
      imports += 1;
      return Promise.resolve();
    },
  };
  const strategies =
    strategy === 'load'
      ? STRATEGIES({ load: [tag] })
      : strategy === 'only'
        ? STRATEGIES({ only: [tag] })
        : strategy === 'visible'
          ? STRATEGIES({ visible: [tag] })
          : strategy === 'idle'
            ? STRATEGIES({ idle: [tag] })
            : STRATEGIES({ media: [tag] });
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win,
    doc: makeDoc(body, readyEvents),
    map,
    strategies,
    ...(strategy === 'media'
      ? {
          mediaQueries: {
            [tag]: {
              matches: true,
              addEventListener: (_type: string, fn: (event: { matches: boolean }) => void) => {
                mediaListener = fn;
              },
            },
          } as unknown as Record<string, MediaQueryList>,
        }
      : {}),
    onIslandLoaded: null,
  });

  // 1. Spend the strategy's initial opportunity while the page has no host.
  if (strategy === 'idle') {
    idleCallbacks[idleCallbacks.length - 1]();
  } else if (strategy === 'visible') {
    // The ready scan found no host, so it observed nothing; nothing to fire.
  }
  const importsBeforeMorph = imports;
  const factoryUnconsumedBeforeMorph = typeof map[tag] === 'function';
  const idleSchedulesBeforeMorph = idleCallbacks.length;

  // 2. The morph inserts the first host, then the post-morph rescan runs.
  body.children.push(new FakeElement(tag));
  scheduler.observeVisible();
  // Resolve whatever the strategy needs to finish its activation step.
  if (strategy === 'idle') idleCallbacks[idleCallbacks.length - 1]();
  if (strategy === 'visible') FakeIO.instances[FakeIO.instances.length - 1].intersect();
  const importsAfterRescan = imports;
  const readyEventsAfterRescan = readyEvents.slice();

  // 3. A second rescan (plus any opportunity it schedules) must stay silent.
  scheduler.observeVisible();
  if (strategy === 'idle' && idleCallbacks.length > idleSchedulesBeforeMorph + 1) {
    idleCallbacks[idleCallbacks.length - 1]();
  }
  if (strategy === 'visible' && FakeIO.instances.length > 1) {
    FakeIO.instances[FakeIO.instances.length - 1].intersect();
  }
  if (strategy === 'media') mediaListener?.({ matches: true });
  return {
    strategy,
    importsBeforeMorph,
    factoryUnconsumedBeforeMorph,
    idleSchedulesBeforeMorph,
    importsAfterRescan,
    readyEventsAfterRescan,
    importsAfterSecondRescan: imports,
    readyEventsAfterSecondRescan: readyEvents.slice(),
  };
}

export function mediaFixture(options: { matches: boolean; hostAtStart: boolean }) {
  const readyEvents: ReadyEvent[] = [];
  const body = options.hostAtStart
    ? treeWithTags('x-media')
    : (new FakeElement('body') as FakeElement);
  let imports = 0;
  let listeners = 0;
  const mediaQueries = {
    'x-media': {
      matches: options.matches,
      addEventListener: (_type: string, _fn: (event: { matches: boolean }) => void) => {
        listeners += 1;
      },
    },
  } as unknown as Record<string, MediaQueryList>;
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
    mediaQueries,
    onIslandLoaded: null,
  });
  return {
    readyEvents,
    body,
    scheduler,
    mediaQueries,
    listeners: () => listeners,
    imports: () => imports,
  };
}

export function lateHostFixture(options: {
  tags?: string[];
  body?: FakeElement;
  map?: Record<string, () => Promise<unknown>>;
}) {
  const readyEvents: ReadyEvent[] = [];
  const hostTimeouts: HostTimeoutEvent[] = [];
  const loaded: string[] = [];
  const body = options.body ?? new FakeElement('body');
  const tags = options.tags ?? ['x-late'];
  const map =
    options.map ??
    Object.fromEntries(
      tags.map((tag) => [
        tag,
        () => {
          loaded.push(tag);
          return Promise.resolve();
        },
      ]),
    );
  const timers = makeTimers();
  const scheduler = createIslandScheduler({
    log: { warn: () => {} },
    idleFallbackTimeoutMs: 25,
    win: makeWin(timers.win),
    doc: makeDoc(body, readyEvents, hostTimeouts),
    map,
    strategies: STRATEGIES({ load: tags }),
    onIslandLoaded: null,
  });
  return { body, timers, scheduler, readyEvents, hostTimeouts, loaded };
}

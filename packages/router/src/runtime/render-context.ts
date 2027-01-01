import type { HydrateStrategy } from '@openelement/protocol/island';
import type { IslandUsage } from '../types.ts';

/** Per-request SSR tracker recording islands and enhanced forms actually rendered. */
export interface RenderTracker {
  readonly islands: IslandUsage[];
  formEnhanced: boolean;
  trackIsland(usage: IslandUsage): void;
  markFormEnhance(): void;
}

/** Async-local storage compatible surface used to isolate concurrent renders. */
export interface TrackerStorage {
  run<T>(tracker: RenderTracker, fn: () => T): T;
  getStore(): RenderTracker | undefined;
}

interface RenderBridge {
  storage?: TrackerStorage;
  readonly stack: RenderTracker[];
}

const BRIDGE_KEY: symbol = Symbol.for('openelement.render-context.v1');

function bridge(): RenderBridge {
  const holder = globalThis as unknown as Record<symbol, RenderBridge | undefined>;
  let value = holder[BRIDGE_KEY];
  if (!value) {
    value = { stack: [] };
    holder[BRIDGE_KEY] = value;
  }
  return value;
}

/** Install the AsyncLocalStorage-backed tracker storage for this process. */
export function installTrackerStorage(storage: TrackerStorage): void {
  bridge().storage = storage;
}

/** Create a fresh per-request tracker. */
export function createRenderTracker(): RenderTracker {
  const seen = new Set<string>();
  const islands: IslandUsage[] = [];
  return {
    islands,
    formEnhanced: false,
    trackIsland(usage: IslandUsage): void {
      const key = `${usage.tag}\u0000${usage.moduleId}\u0000${usage.activate}\u0000${usage.media ?? ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      islands.push(usage);
    },
    markFormEnhance(): void {
      this.formEnhanced = true;
    },
  };
}

/** Return the tracker active for the current synchronous/async render. */
export function currentRenderTracker(): RenderTracker | undefined {
  const state = bridge();
  const stored = state.storage?.getStore();
  if (stored) return stored;
  return state.stack[state.stack.length - 1];
}

/** Run a render function with `tracker` active. */
export function runWithRenderTracker<T>(tracker: RenderTracker, fn: () => T): T {
  const state = bridge();
  if (state.storage) return state.storage.run(tracker, fn);
  state.stack.push(tracker);
  try {
    return fn();
  } finally {
    state.stack.pop();
  }
}

/** Record an island used by the current request, if a render is active. */
export function trackCurrentIsland(usage: IslandUsage): void {
  currentRenderTracker()?.trackIsland(usage);
}

/** Mark that the current request rendered an enhanced form. */
export function markCurrentFormEnhance(): void {
  currentRenderTracker()?.markFormEnhance();
}

type IslandTrackFn = (
  tag: string,
  moduleId: string,
  activate: HydrateStrategy,
  media?: string,
) => void;

const HOOK_KEY: symbol = Symbol.for('openelement.island-track-hook.v1');

/**
 * Install the compiler-facing tracker hook once on `globalThis`.
 * Compiled island call sites invoke `globalThis.__oeTrackIsland?.(...)`.
 */
export function installIslandTrackerHook(): void {
  const holder = globalThis as unknown as Record<string, unknown> & Record<symbol, unknown>;
  if (holder[HOOK_KEY] === true) return;
  holder[HOOK_KEY] = true;
  const hook: IslandTrackFn = (tag, moduleId, activate, media) => {
    trackCurrentIsland({ tag, moduleId, activate, ...(media !== undefined ? { media } : {}) });
  };
  holder.__oeTrackIsland = hook;
}

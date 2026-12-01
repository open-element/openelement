/**
 * island-scheduler contract (extracted from island-scheduler.ts).
 *
 * The public types the generated client entry and the in-page scheduler share:
 * the injected deps (window/document/map/strategies/media queries), the
 * scheduler surface, and the logger/media-query shapes the strategy installers
 * consume. Import-free, so it bundles into any consumer build unchanged.
 *
 * This is the contract half of the single-owner island scheduling mechanism
 * (#606); `island-scheduler.ts` remains its ONE owner.
 */

/** Minimal logger surface shared with the generated client entry. */
interface SchedulerLogger {
  warn: (...args: unknown[]) => void;
}

export interface MediaQueryListLike {
  matches: boolean;
  addEventListener?: (type: 'change', listener: (event: MediaQueryListLike) => void) => void;
  addListener?: (listener: (event: MediaQueryListLike) => void) => void;
}

export interface IslandSchedulerDeps {
  log: SchedulerLogger;
  win: Window & typeof globalThis;
  doc: Document;
  /** Tag name -> dynamic import factory; entries are nulled once loaded. */
  map: Record<string, (() => Promise<unknown>) | null>;
  /** Island tag names per hydration strategy bucket. */
  strategies: {
    load: readonly string[];
    idle: readonly string[];
    visible: readonly string[];
    /** Tags whose capability is gated by `mediaQueries`. */
    media?: readonly string[];
    only: readonly string[];
  };
  /** One matchMedia result per media-gated tag. Missing entries fail closed. */
  mediaQueries?: Record<string, MediaQueryListLike | null | undefined>;
  /**
   * Idle-hydration scheduling fallback in milliseconds when neither
   * `requestIdleCallback` nor `requestAnimationFrame` exists — the generated
   * entry serializes the element policy constant
   * (IDLE_FALLBACK_TIMEOUT_MS) at build time; this import-free module never
   * hard-codes the number.
   */
  idleFallbackTimeoutMs: number;
  /**
   * Runs (macrotask-deferred) after an island module resolves. The form loader
   * uses it to find newly opened shadow roots (#584). Null when the app
   * has no enhanced-form capability.
   */
  onIslandLoaded: (() => void) | null;
}

export interface IslandScheduler {
  /**
   * The post-morph rescan (the enhance layer calls it after every morph):
   * re-run the eager buckets, re-arm the idle attempt while a factory is
   * still unconsumed, re-read the media matches, and observe new
   * client:visible hosts. A replaced visible island is a new element and
   * gets a fresh observer (#562); a host that arrived after its strategy's
   * opportunity was spent is activated here (#1544/B2 follow-up, F01).
   */
  observeVisible: () => void;
}

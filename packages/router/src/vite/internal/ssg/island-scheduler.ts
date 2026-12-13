/**
 * Activate a tag once, only when an instance is present in the light DOM
 * or an open shadow root. Missing hosts retain their factories for later
 * rescans after a morph, a media change or an asynchronous island import.
 */
import {
  installMediaStrategy,
  installVisibleStrategy,
  visitHosts,
} from './island-strategy-installers.ts';
import type { IslandScheduler, IslandSchedulerDeps } from './island-scheduler-contract.ts';

export type { IslandScheduler, IslandSchedulerDeps };
export { installMediaStrategy, installVisibleStrategy };

interface OptionalStrategies {
  visible?: typeof installVisibleStrategy;
  media?: typeof installMediaStrategy;
}

export function createIslandScheduler(deps: IslandSchedulerDeps): IslandScheduler {
  return createIslandSchedulerWithStrategies(deps, {
    visible: installVisibleStrategy,
    media: installMediaStrategy,
  });
}

export function createIslandSchedulerWithStrategies(
  deps: IslandSchedulerDeps,
  optional: OptionalStrategies,
): IslandScheduler {
  const { log, win, doc, map, strategies } = deps;

  const LATE_HOST_DELAYS_MS = [0, 25, 100, 250, 750, 1500];
  const LATE_HOST_WINDOW_MS = 3000;
  const LATE_HOST_MAX_WINDOWS = 3;
  const LATE_HOST_MAX_TOTAL_MS = 9000;
  let probeWindow = 0;
  let probeAttempt = 0;
  let probeStartTs = 0;
  let probeStartedAt = 0;
  let probePending = false;
  let probeTimer = 0;
  let probeAwaiting = false;
  let probeDone = false;
  // A visible host waiting for intersection is present, even with a live factory.
  const probeSettled = new Set<string>();

  function probeNow(): number {
    const source = win.Date as unknown as { now?: () => number } | undefined;
    return typeof source?.now === 'function' ? source.now() : Date.now();
  }

  function load(tag: string): boolean {
    const factory = map[tag];
    // A preceding factory or ready listener can synchronously change the DOM.
    if (!factory || !visitHosts(doc, tag)) return false;
    factory()
      .then(() => {
        onIslandLoadActivity();
        if (deps.onIslandLoaded) {
          win.setTimeout(() => {
            deps.onIslandLoaded?.();
          }, 0);
        }
      })
      .catch((e: unknown) => log.warn(tag, e));
    map[tag] = null;
    return true;
  }

  function startBucket(strategy: string, tags: readonly string[]): void {
    const activated = tags.filter(load);
    if (activated.length > 0) dispatchReady(strategy, activated);
  }

  function dispatchReady(strategy: string, tags: readonly string[]): void {
    doc.dispatchEvent(
      new win.CustomEvent('open:ready', {
        detail: { strategy: strategy, islands: tags },
      }),
    );
  }

  startBucket('load', strategies.load);

  startBucket('only', strategies.only);

  const observeVisible = optional.visible?.(deps, { load, startBucket, dispatchReady });
  const media = optional.media?.(deps, { load, dispatchReady, armProbe });

  function rescan(): void {
    startBucket('load', strategies.load);
    startBucket('only', strategies.only);
    if (!idlePending && idleTags.some((tag) => map[tag])) scheduleIdle();
    media?.rescan();
    observeVisible?.();
  }

  const idleTags = strategies.idle;
  let idlePending = false;

  function scheduleIdle(): void {
    idlePending = true;
    const deferred = (): void => {
      idlePending = false;
      startBucket('idle', idleTags);
      // The first idle callback may have run before a host arrived.
      armProbe();
    };
    const schedule: (fn: () => void) => unknown =
      win.requestIdleCallback ||
      win.requestAnimationFrame ||
      ((fn) => win.setTimeout(fn, deps.idleFallbackTimeoutMs));
    schedule(deferred);
  }

  if (idleTags.length > 0) scheduleIdle();

  function pendingTags(): Set<string> {
    const pending = new Set<string>();
    const add = (tag: string): void => {
      if (map[tag] && !probeSettled.has(tag)) pending.add(tag);
    };
    for (const tag of strategies.load) add(tag);
    for (const tag of strategies.only) add(tag);
    for (const tag of strategies.visible) add(tag);
    if (!idlePending) {
      for (const tag of idleTags) add(tag);
    }
    media?.appendPending(add);
    return pending;
  }

  function scheduleProbe(delayMs: number): void {
    if (probePending || probeDone) return;
    try {
      probePending = true;
      probeTimer = win.setTimeout(() => {
        probePending = false;
        probe(probeNow());
      }, delayMs);
    } catch {
      probePending = false;
      probeDone = true;
    }
  }

  function probe(now: number): void {
    if (probeDone) return;
    // A throttled timer can wake past the deadline. Never scan on expiry.
    if (probeAwaiting || now - probeStartedAt >= LATE_HOST_MAX_TOTAL_MS) {
      giveUp(now);
      return;
    }
    const pending = pendingTags();
    if (pending.size === 0) {
      probeDone = true;
      return;
    }
    const count = pending.size;
    visitHosts(doc, [...pending].join(','), (host) => {
      if (pending.delete(host.localName)) probeSettled.add(host.localName);
      return !pending.size;
    });
    if (pending.size < count) {
      rescan();
      if (pendingTags().size === 0) {
        probeDone = true;
        return;
      }
    }
    probeAttempt++;
    if (probeAttempt >= LATE_HOST_DELAYS_MS.length || now - probeStartTs >= LATE_HOST_WINDOW_MS) {
      endWindow(now);
      return;
    }
    scheduleProbe(LATE_HOST_DELAYS_MS[probeAttempt]!);
  }

  function endWindow(now: number): void {
    if (probeWindow >= LATE_HOST_MAX_WINDOWS) {
      giveUp(now);
      return;
    }
    probeAwaiting = true;
    scheduleProbe(Math.min(LATE_HOST_WINDOW_MS, probeStartedAt + LATE_HOST_MAX_TOTAL_MS - now));
  }

  // Only a completed import can open another window within the absolute cap.
  function onIslandLoadActivity(): void {
    if (probeDone || !probeAwaiting) return;
    const now = probeNow();
    win.clearTimeout(probeTimer);
    probePending = false;
    if (now - probeStartedAt >= LATE_HOST_MAX_TOTAL_MS) {
      giveUp(now);
      return;
    }
    probeAwaiting = false;
    probeWindow++;
    probeAttempt = 0;
    probeStartTs = now;
    scheduleProbe(0);
  }

  function giveUp(now: number): void {
    const pending = pendingTags();
    probeDone = true;
    probeAwaiting = false;
    if (!pending.size) return;
    doc.dispatchEvent(
      new win.CustomEvent('open:island-host-timeout', {
        detail: {
          pending: [...pending],
          attempts: probeAttempt,
          elapsedMs: now - probeStartedAt,
        },
      }),
    );
  }

  function armProbe(): void {
    if (probeWindow > 0) return;
    if (pendingTags().size === 0) return;
    probeWindow = 1;
    probeStartedAt = probeNow();
    probeStartTs = probeStartedAt;
    scheduleProbe(0);
  }

  function rescanAndArm(): void {
    rescan();
    armProbe();
  }

  if (!strategies.visible.length) armProbe();
  else if (doc.readyState === 'loading')
    doc.addEventListener('DOMContentLoaded', rescanAndArm, { once: true });
  else rescanAndArm();

  return { observeVisible: rescanAndArm };
}

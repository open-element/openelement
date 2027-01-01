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

// Called only by scope-owning or competing activation groups, before imports.
export function supportsScopedOwners(owners: string): boolean {
  if (
    typeof customElements.initialize === 'function' &&
    'shadowRootCustomElementRegistry' in HTMLTemplateElement.prototype &&
    'customElementRegistry' in ShadowRoot.prototype &&
    'customElementRegistry' in Element.prototype
  ) {
    try {
      if (new CustomElementRegistry() !== customElements) return true;
    } catch {
      // An exposed but non-constructible registry cannot isolate a definition.
    }
  }
  if (!visitHosts(document, owners)) return true;
  console.warn(
    '[openElement] Scoped custom elements unavailable for ' +
      owners +
      '. Preserving the HTML fallback.',
  );
  return false;
}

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

const HYDRATE_MARKER_ATTRIBUTE = 'data-island-activate';
const HYDRATE_RANK: Readonly<Record<string, number>> = {
  load: 0,
  only: 0,
  visible: 1,
  idle: 2,
  media: 3,
};

function bucketTagStrategies(strategies: IslandSchedulerDeps['strategies']): Map<string, string> {
  const result = new Map<string, string>();
  for (const name of ['load', 'idle', 'visible', 'media', 'only'] as const) {
    for (const tag of strategies[name] ?? []) result.set(tag, name);
  }
  return result;
}

/**
 * ADR-0207 §4: call-site `hydrate` overrides emit a host marker attribute.
 * Resolve each tag's effective bucket from its on-page hosts so a call-site
 * `visible`/`idle`/`only`/`load` override changes that island's activation
 * strategy without leaking the reserved `hydrate` prop to the component.
 */
function effectiveHostStrategies(
  deps: Pick<IslandSchedulerDeps, 'doc' | 'strategies'>,
): IslandSchedulerDeps['strategies'] {
  const { doc, strategies } = deps;
  if (typeof doc.querySelector !== 'function') return strategies;
  if (doc.querySelector(`[${HYDRATE_MARKER_ATTRIBUTE}]`) === null) return strategies;
  const defaultBuckets = bucketTagStrategies(strategies);
  const effective: Record<string, string[]> = {
    load: [],
    idle: [],
    visible: [],
    media: [],
    only: [],
  };
  if (defaultBuckets.size > 0) {
    // One document+shadow traversal for every declared tag: visitHosts builds
    // a single comma-joined selector list (with literal dots escaped) and
    // walks each open root once instead of rescanning the tree per tag.
    const hostsByTag = new Map<string, Element[]>();
    visitHosts(doc, [...defaultBuckets.keys()].join(','), (host) => {
      if (!defaultBuckets.has(host.localName)) return false;
      const hosts = hostsByTag.get(host.localName);
      if (hosts) hosts.push(host);
      else hostsByTag.set(host.localName, [host]);
      return false;
    });
    for (const [tag, defaultBucket] of defaultBuckets) {
      const hosts = hostsByTag.get(tag);
      if (!hosts || hosts.length === 0) {
        (effective[defaultBucket] ??= []).push(tag);
        continue;
      }
      let chosen: string | null = null;
      for (const host of hosts) {
        const raw = host.getAttribute(HYDRATE_MARKER_ATTRIBUTE);
        const required = raw !== null && raw in HYDRATE_RANK ? raw : defaultBucket;
        if (chosen === null || (HYDRATE_RANK[required] ?? 99) < (HYDRATE_RANK[chosen] ?? 99)) {
          chosen = required;
        }
      }
      (effective[chosen ?? defaultBucket] ??= []).push(tag);
    }
  }
  return {
    ...strategies,
    load: effective.load ?? [],
    idle: effective.idle ?? [],
    visible: effective.visible ?? [],
    media: effective.media ?? [],
    only: effective.only ?? [],
  };
}

export function createIslandSchedulerWithStrategies(
  deps: IslandSchedulerDeps,
  optional: OptionalStrategies,
): IslandScheduler {
  const { log, win, doc, map } = deps;
  const strategies = effectiveHostStrategies(deps);
  const effectiveDeps: IslandSchedulerDeps =
    strategies === deps.strategies ? deps : { ...deps, strategies };

  const LATE_HOST_DELAYS_MS = [0, 25, 100, 250, 750, 1500];
  const LATE_HOST_WINDOW_MS = 3000;
  const LATE_HOST_MAX_WINDOWS = 3;
  const LATE_HOST_MAX_TOTAL_MS = 9000;
  // Only armProbe starts the chain. Each timer schedules at most one successor,
  // and a completed import cancels the waiting timer before opening a new window.
  let probeWindow = 0;
  let probeAttempt = 0;
  let probeStartTs = 0;
  let probeStartedAt = 0;
  let probeTimer = 0;
  let probeAwaiting = false;
  // A visible host waiting for intersection is present, even with a live factory.
  const probeSettled = new Set<string>();

  function probeNow(): number {
    return win.Date?.now?.() ?? Date.now();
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

  function eager(): void {
    startBucket('load', strategies.load);
    startBucket('only', strategies.only);
  }
  eager();

  const observeVisible = optional.visible?.(effectiveDeps, {
    load,
    startBucket,
    dispatchReady,
  });
  const media = optional.media?.(effectiveDeps, { load, dispatchReady, armProbe });

  let idlePending = false;
  function scheduleIdle(): void {
    if (idlePending || !strategies.idle.some((tag) => map[tag])) return;
    idlePending = true;
    const run = () => {
      idlePending = false;
      startBucket('idle', strategies.idle);
      armProbe();
    };
    const schedule = win.requestIdleCallback || win.requestAnimationFrame;
    if (schedule) schedule.call(win, run);
    else win.setTimeout(run, deps.idleFallbackTimeoutMs);
  }

  function rescan(): void {
    eager();
    scheduleIdle();
    media?.rescan();
    observeVisible?.();
  }

  scheduleIdle();

  function pendingTags(): Set<string> {
    const pending = new Set<string>();
    const add = (tag: string): void => {
      if (map[tag] && !probeSettled.has(tag)) pending.add(tag);
    };
    strategies.load.forEach(add);
    strategies.only.forEach(add);
    strategies.visible.forEach(add);
    if (!idlePending) strategies.idle.forEach(add);
    media?.appendPending(add);
    return pending;
  }

  function scheduleProbe(delayMs: number): void {
    try {
      probeTimer = win.setTimeout(() => probe(probeNow()), delayMs);
    } catch {
      probeAwaiting = false;
    }
  }

  function probe(now: number): void {
    // A throttled timer can wake past the deadline. Never scan on expiry.
    if (probeAwaiting || now - probeStartedAt >= LATE_HOST_MAX_TOTAL_MS) {
      giveUp(now);
      return;
    }
    const pending = pendingTags();
    if (pending.size === 0) return;
    const count = pending.size;
    visitHosts(doc, [...pending].join(','), (host) => {
      if (pending.delete(host.localName)) probeSettled.add(host.localName);
      return !pending.size;
    });
    if (pending.size < count) {
      rescan();
      if (pendingTags().size === 0) return;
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
    if (!probeAwaiting) return;
    const now = probeNow();
    win.clearTimeout(probeTimer);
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
    if (probeWindow || !pendingTags().size) return;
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

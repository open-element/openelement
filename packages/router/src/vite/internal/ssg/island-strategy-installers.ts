/**
 * island strategy installers (extracted from island-scheduler.ts).
 *
 * The `visible` and `media` strategies: `visible` loads when an instance
 * enters the viewport (deep, shadow-root-aware query, #562), `media` when its
 * declarative media query matches. Both installers are pure wiring over the
 * injected deps and the scheduler's strategy hooks; the generated client
 * entry imports only the installers its declared buckets require.
 *
 * These installers are the strategy half of the single-owner island
 * scheduling mechanism (#606); `island-scheduler.ts` remains its ONE owner.
 */

import type { IslandSchedulerDeps, MediaQueryListLike } from './island-scheduler-contract.ts';

interface StrategyHooks {
  load(tag: string): boolean;
  startBucket(strategy: string, tags: readonly string[]): void;
  dispatchReady(strategy: string, tags: readonly string[]): void;
  armProbe(): void;
}

export function installVisibleStrategy(
  { doc, win, map, strategies }: IslandSchedulerDeps,
  { load, startBucket, dispatchReady }: Omit<StrategyHooks, 'armProbe'>,
): () => void {
  // client:visible islands - load when their element enters viewport
  const visibleTags = strategies.visible;
  // Activation consumes a whole tag, so one observer owns all of its hosts.
  const groups = new Map<string, { observer: IntersectionObserver; hosts: Set<Element> }>();

  function collectHosts(root: ParentNode, pending: Map<string, Set<Element>>): void {
    // Keep native tag matching and share the shadow-root search across tags (#562).
    for (const [tag, hosts] of pending) {
      const found = root.querySelectorAll(tag);
      for (let i = 0; i < found.length; i++) hosts.add(found[i]);
    }
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const shadow = all[i].shadowRoot;
      if (shadow) collectHosts(shadow, pending);
    }
  }

  function createObserver(tag: string): IntersectionObserver {
    const observer = new win.IntersectionObserver(
      (entries) => {
        // A queued batch can outlive a rescan or even a disconnect (#1039).
        if (groups.get(tag)?.observer !== observer) return;
        const visible = entries.some(
          ({ target, isIntersecting }) => isIntersecting && target.isConnected !== false,
        );
        if (!visible) return;
        observer.disconnect();
        groups.delete(tag);
        if (load(tag)) dispatchReady('visible', [tag]);
      },
      { rootMargin: '200px' },
    );
    return observer;
  }

  return function observeVisible(): void {
    if (visibleTags.length === 0) return;
    if (typeof win.IntersectionObserver !== 'function') {
      startBucket('visible', visibleTags);
      return;
    }
    const pending = new Map<string, Set<Element>>();
    for (const tag of visibleTags) {
      if (map[tag]) pending.set(tag, new Set());
    }
    if (!pending.size) return;
    collectHosts(doc, pending);
    for (const [tag, hosts] of pending) {
      let previous = groups.get(tag);
      // Renew on removal: unobserve alone cannot cancel queued entries if
      // the same element returns before delivery while siblings stay mounted.
      if (previous) {
        for (const el of previous.hosts) {
          if (hosts.has(el)) continue;
          previous.observer.disconnect();
          groups.delete(tag);
          previous = undefined;
          break;
        }
      }
      if (!hosts.size) continue;
      const observer = previous?.observer ?? createObserver(tag);
      groups.set(tag, { observer, hosts });
      for (const el of hosts) {
        if (!previous?.hosts.has(el)) observer.observe(el);
      }
    }
  };
}

export function installMediaStrategy(
  deps: IslandSchedulerDeps,
  { load, dispatchReady, armProbe }: Omit<StrategyHooks, 'startBucket'>,
): {
  rescan: () => void;
  appendPending(add: (tag: string) => void): void;
} {
  const { strategies, log, map } = deps;
  // client:media islands - import when their declarative media query matches.
  // The generated entry creates these MediaQueryList values before
  // constructing the scheduler. Delivery is one-shot per tag; subsequent
  // route morphs see the native custom-element constructor already registered.
  const mediaTags = strategies.media ?? [];
  const mediaReady = new Set<string>();

  const dispatchMedia = (tag: string): void => {
    if (mediaReady.has(tag)) return;
    if (!load(tag)) return;
    mediaReady.add(tag);
    dispatchReady('media', [tag]);
  };

  for (const tag of mediaTags) {
    const query = deps.mediaQueries?.[tag];
    if (!query) {
      log.warn(`Media island "${tag}" has no supported matchMedia result; delivery skipped`);
      continue;
    }
    if (query.matches) dispatchMedia(tag);
    const listener = (event: MediaQueryListLike): void => {
      if (!event.matches) return;
      dispatchMedia(tag);
      // FR-02: this listener is the ONLY event a query that starts
      // non-matching ever produces, and dispatchMedia() is a no-op while the
      // page has no host. Without an arm here a host created after the
      // transition would never be discovered (the construction-time arm
      // could not see this tag). Arming is idempotent and adds no activation
      // authority: load() still owns the host gate.
      if (map[tag]) armProbe();
    };
    if (query.addEventListener) query.addEventListener('change', listener);
    else if (query.addListener) query.addListener(listener);
  }

  /**
   * Re-read the current match result for every media tag whose factory is
   * still in the map. A query that matched at construction made its one
   * activation attempt then; with no host on the page it was a no-op and the
   * factory stayed unconsumed. After a morph the host exists, and an
   * always-matching query never fires a later `change` event, so this rescan
   * is the only recovery path. The map entry remains the one-shot guard; the
   * `change` listener above keeps covering a query that starts matching later.
   */
  function rescan(): void {
    for (const tag of mediaTags) {
      if (!map[tag]) continue;
      if (deps.mediaQueries?.[tag]?.matches) dispatchMedia(tag);
    }
  }

  return {
    rescan,
    appendPending(add: (tag: string) => void): void {
      for (const tag of mediaTags) {
        if (deps.mediaQueries?.[tag]?.matches === true) add(tag);
      }
    },
  };
}

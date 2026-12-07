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
  // Element -> observer, so a detached island can be released (it can never
  // intersect again) and a remove/reinsert before intersection is re-observed
  // instead of being skipped forever (#1039).
  const observedEls = new Map<Element, IntersectionObserver>();

  function queryAllDeep(root: ParentNode, tag: string, out: Element[]): void {
    // Islands live inside page-element shadow roots; a plain
    // document.querySelectorAll never sees them (#562).
    const found = root.querySelectorAll(tag);
    for (let i = 0; i < found.length; i++) out.push(found[i]);
    const all = root.querySelectorAll('*');
    for (let j = 0; j < all.length; j++) {
      const shadow = (all[j] as HTMLElement).shadowRoot;
      if (shadow) queryAllDeep(shadow, tag, out);
    }
  }

  return function observeVisible(): void {
    if (visibleTags.length === 0) return;
    if (typeof win.IntersectionObserver !== 'function') {
      startBucket('visible', visibleTags);
      return;
    }
    // Release detached islands before scanning: their observers can never
    // fire again, and keeping them referenced leaks the whole subtree.
    // isConnected is compared strictly so non-DOM test doubles (which do
    // not implement it) are left alone.
    for (const [el, obs] of observedEls) {
      if (el.isConnected === false) {
        obs.disconnect();
        observedEls.delete(el);
      }
    }
    visibleTags.forEach((tag) => {
      if (!map[tag]) return;
      const els: Element[] = [];
      queryAllDeep(doc, tag, els);
      els.forEach((el) => {
        // Re-observable after a morph: a replaced island is a new element and
        // gets a fresh observer (#562).
        if (observedEls.has(el)) return;
        const Observer = win.IntersectionObserver;
        const obs = new Observer(
          (entries) => {
            entries.forEach((entry) => {
              if (entry.isIntersecting) {
                if (load(tag)) dispatchReady('visible', [tag]);
                obs.disconnect();
                observedEls.delete(el);
              }
            });
          },
          { rootMargin: '200px' },
        );
        observedEls.set(el, obs);
        obs.observe(el);
      });
    });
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

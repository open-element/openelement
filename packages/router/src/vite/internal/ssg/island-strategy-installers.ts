import type { IslandSchedulerDeps, MediaQueryListLike } from './island-scheduler-contract.ts';

// Stop the whole traversal on the first match, or when the visitor is done.
// The probe and visible observers share a single selector list per root.
export function visitHosts(
  root: ParentNode,
  tags: string,
  visit?: (host: Element) => boolean,
): boolean {
  // Dots are literal in custom element names, including before a digit.
  const selector = tags.replaceAll('.', '\\.');
  function walk(scope: ParentNode): boolean {
    const hits = scope.querySelectorAll(selector);
    for (let i = 0; i < hits.length; i++) {
      if (!visit || visit(hits[i])) return true;
    }
    const all = scope.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const shadow = all[i].shadowRoot;
      if (
        shadow &&
        (shadow.customElementRegistry === undefined ||
          shadow.customElementRegistry === shadow.ownerDocument.defaultView?.customElements) &&
        walk(shadow)
      )
        return true;
    }
    return false;
  }
  return walk(root);
}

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
  const visibleTags = strategies.visible;
  const groups = new Map<string, { observer: IntersectionObserver; hosts: Set<Element> }>();

  function createObserver(tag: string): IntersectionObserver {
    const observer = new win.IntersectionObserver(
      (entries) => {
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
    visitHosts(doc, [...pending.keys()].join(','), (host) => {
      pending.get(host.localName)?.add(host);
      return false;
    });
    for (const [tag, hosts] of pending) {
      let previous = groups.get(tag);
      // Replacing an observer invalidates queued entries from removed hosts.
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
  const mediaTags = strategies.media ?? [];

  const dispatchMedia = (tag: string): void => {
    if (load(tag)) dispatchReady('media', [tag]);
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
      if (map[tag]) armProbe();
    };
    if (query.addEventListener) query.addEventListener('change', listener);
    else if (query.addListener) query.addListener(listener);
  }

  function matching(add: (tag: string) => void): void {
    for (const tag of mediaTags) {
      if (map[tag] && deps.mediaQueries?.[tag]?.matches) add(tag);
    }
  }
  // A matching query may have had no host at startup and never fire a change.
  return { rescan: () => matching(dispatchMedia), appendPending: matching };
}

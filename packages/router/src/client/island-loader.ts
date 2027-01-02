import { isForbiddenPropKey } from '@openelement/protocol/security';

/** Loader function or URL string for one island tag. */
export type IslandLoader = () => Promise<unknown>;

/** Registry mapping custom-element tags to lazy loaders or module URLs. */
export type IslandRegistry = Readonly<Record<string, IslandLoader | string>>;

const scheduled = new WeakSet<Element>();
const inflight = new Map<string, Promise<unknown>>();

function importUrl(url: string): Promise<unknown> {
  return import(/* @vite-ignore */ url);
}

function sameOriginModuleUrl(raw: string): string | null {
  if (typeof location === 'undefined') return null;
  try {
    const url = new URL(raw, location.href);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.origin !== location.origin) return null;
    return url.href;
  } catch {
    return null;
  }
}

function normalizeLoader(
  entry: IslandLoader | string | undefined,
  tag: string,
): IslandLoader | null {
  if (typeof entry === 'function') return entry;
  if (typeof entry === 'string' && entry.length > 0) {
    const href = sameOriginModuleUrl(entry);
    if (!href) {
      console.error(`[openElement] refused island module for <${tag}>: unsafe or cross-origin URL`);
      return null;
    }
    return () => importUrl(href);
  }
  return null;
}

function loadTag(tag: string, loader: IslandLoader): Promise<unknown> {
  const existing = inflight.get(tag);
  if (existing) return existing;
  const pending = Promise.resolve()
    .then(() => loader())
    .catch((error: unknown) => {
      inflight.delete(tag);
      console.error(`[openElement] failed to load island <${tag}>:`, error);
    });
  inflight.set(tag, pending);
  return pending;
}

interface InteractionHost extends HTMLElement {
  __oeQueue?: unknown[];
}

const INTERACTION_EVENTS: readonly string[] = ['pointerdown', 'keydown', 'focusin', 'click'];

function queueInteractionEvent(host: HTMLElement, event: Event): void {
  const holder = host as InteractionHost;
  if (!Array.isArray(holder.__oeQueue)) holder.__oeQueue = [];
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  const candidate = path[0] ?? event.target ?? host;
  const target = typeof (candidate as EventTarget).dispatchEvent === 'function' ? candidate : host;
  holder.__oeQueue.push({
    type: event.type,
    target,
    bubbles: event.bubbles,
    composed: event.composed,
    cancelable: event.cancelable,
    ...('detail' in event ? { detail: (event as CustomEvent).detail } : {}),
  });
}

function scheduleInteraction(host: HTMLElement, tag: string, trigger: () => void): void {
  const events = INTERACTION_EVENTS;
  let active = true;
  const cleanup = (): void => {
    if (!active) return;
    active = false;
    for (const name of events) host.removeEventListener(name, handler, true);
  };
  const handler = (event: Event): void => {
    queueInteractionEvent(host, event);
    trigger();
    if (typeof customElements !== 'undefined' && typeof customElements.whenDefined === 'function') {
      void customElements.whenDefined(tag).then(cleanup, cleanup);
    } else {
      cleanup();
    }
  };
  for (const name of events) host.addEventListener(name, handler, true);
}

let visibleObserver: IntersectionObserver | null = null;
const visibleWatches = new Map<Element, () => void>();

function scheduleVisible(host: HTMLElement, trigger: () => void): void {
  if (typeof IntersectionObserver !== 'function') {
    trigger();
    return;
  }
  visibleObserver ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const callback = visibleWatches.get(entry.target);
        if (!callback) continue;
        visibleWatches.delete(entry.target);
        visibleObserver?.unobserve(entry.target);
        callback();
      }
    },
    { rootMargin: '200px' },
  );
  visibleWatches.set(host, trigger);
  visibleObserver.observe(host);
}

const mediaCleanups = new Map<HTMLElement, () => void>();

function scheduleMedia(host: HTMLElement, trigger: () => void): void {
  const query = host.getAttribute('data-oe-media') ?? '';
  if (!query || typeof matchMedia !== 'function') {
    trigger();
    return;
  }
  const mql = matchMedia(query);
  if (mql.matches) {
    trigger();
    return;
  }
  const onChange = (event: MediaQueryListEvent): void => {
    if (!event.matches) return;
    mediaCleanups.delete(host);
    mql.removeEventListener('change', onChange);
    trigger();
  };
  mediaCleanups.set(host, () => mql.removeEventListener('change', onChange));
  mql.addEventListener('change', onChange);
}

function pruneDetachedSchedules(): void {
  for (const host of [...visibleWatches.keys()]) {
    if (host.isConnected) continue;
    visibleWatches.delete(host);
    visibleObserver?.unobserve(host);
  }
  for (const [host, cleanup] of [...mediaCleanups]) {
    if (host.isConnected) continue;
    cleanup();
    mediaCleanups.delete(host);
  }
}

function scheduleIdle(trigger: () => void): void {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(() => trigger(), { timeout: 2000 });
  } else {
    setTimeout(trigger, 1);
  }
}

/**
 * Activate every `[data-oe-activate]` island according to its hydration
 * strategy. Pages with no island hosts and no enhanced forms load this module
 * zero times.
 */
export function activateIslands(registry: IslandRegistry): void {
  if (typeof document === 'undefined') return;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => activateIslands(registry), { once: true });
    return;
  }
  for (const host of document.querySelectorAll<HTMLElement>('[data-oe-activate]')) {
    if (scheduled.has(host)) continue;
    const tag = host.tagName.toLowerCase();
    if (isForbiddenPropKey(tag) || !Object.hasOwn(registry, tag)) continue;
    const loader = normalizeLoader(registry[tag], tag);
    if (!loader) continue;
    const strategy = (host.getAttribute('data-oe-activate') || 'load').toLowerCase();
    if (strategy === 'none') continue;
    scheduled.add(host);
    const trigger = (): void => {
      void loadTag(tag, loader);
    };
    if (strategy === 'load' || strategy === 'only') {
      trigger();
    } else if (strategy === 'idle') {
      scheduleIdle(trigger);
    } else if (strategy === 'visible') {
      scheduleVisible(host, trigger);
    } else if (strategy === 'interaction') {
      scheduleInteraction(host, tag, trigger);
    } else if (strategy === 'media') {
      scheduleMedia(host, trigger);
    } else {
      trigger();
    }
  }
}

function registryFromAttribute(raw: string): IslandRegistry | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const registry = Object.create(null) as Record<string, string>;
    for (const [tag, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (isForbiddenPropKey(tag)) continue;
      if (typeof value === 'string' && value.length > 0) registry[tag] = value;
    }
    return registry;
  } catch {
    return null;
  }
}

/** Auto-bootstrap islands from the current document's `script[data-oe-islands]` tag. */
export function autoBootstrap(): void {
  const script = document.querySelector<HTMLScriptElement>('script[data-oe-islands]');
  const raw = script?.getAttribute('data-oe-islands');
  if (!raw) return;
  const registry = registryFromAttribute(raw);
  if (registry) activateIslands(registry);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoBootstrap, { once: true });
  } else {
    autoBootstrap();
  }
  document.addEventListener('oe:islands-updated', () => {
    pruneDetachedSchedules();
    autoBootstrap();
  });
}

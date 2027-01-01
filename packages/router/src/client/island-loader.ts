/** Loader function or URL string for one island tag. */
export type IslandLoader = () => Promise<unknown>;

/** Registry mapping custom-element tags to lazy loaders or module URLs. */
export type IslandRegistry = Readonly<Record<string, IslandLoader | string>>;

const scheduled = new WeakSet<Element>();
const inflight = new Map<string, Promise<unknown>>();

function importUrl(url: string): Promise<unknown> {
  return import(/* @vite-ignore */ url);
}

function normalizeLoader(entry: IslandLoader | string | undefined): IslandLoader | null {
  if (typeof entry === 'function') return entry;
  if (typeof entry === 'string' && entry.length > 0) return () => importUrl(entry);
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

function scheduleInteraction(host: HTMLElement, trigger: () => void): void {
  const events = INTERACTION_EVENTS;
  const cleanup = (): void => {
    for (const name of events) host.removeEventListener(name, handler, true);
  };
  const handler = (event: Event): void => {
    cleanup();
    const holder = host as InteractionHost;
    if (!Array.isArray(holder.__oeQueue)) holder.__oeQueue = [];
    holder.__oeQueue.push(event);
    trigger();
  };
  for (const name of events) host.addEventListener(name, handler, true);
}

function scheduleVisible(host: HTMLElement, trigger: () => void): void {
  if (typeof IntersectionObserver !== 'function') {
    trigger();
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.disconnect();
        trigger();
        return;
      }
    },
    { rootMargin: '200px' },
  );
  observer.observe(host);
}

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
    mql.removeEventListener('change', onChange);
    trigger();
  };
  mql.addEventListener('change', onChange);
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
    const loader = normalizeLoader(registry[tag]);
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
      scheduleInteraction(host, trigger);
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
    const registry: Record<string, string> = {};
    for (const [tag, value] of Object.entries(parsed as Record<string, unknown>)) {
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
  document.addEventListener('oe:islands-updated', autoBootstrap);
}

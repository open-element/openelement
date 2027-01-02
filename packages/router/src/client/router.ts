import { isForbiddenPropKey } from '@openelement/protocol/security';

/** Client router mode. */
export type RouterMode = 'history' | 'hash' | 'auto';

/** One client route: a URLPattern path, optional tag and navigation guard. */
export interface RouteConfig {
  path: string;
  tagName?: string;
  guard?: () => boolean | string | Promise<boolean | string>;
}

/** Options accepted by {@link createRouter}. */
export interface RouterOptions {
  mode: RouterMode;
  routes: readonly RouteConfig[];
  onChange?: () => void | Promise<void>;
}

/** Live client router handle. */
export interface RouterInstance {
  navigate(path: string): Promise<void>;
  replace(path: string): Promise<void>;
  dispose(): void;
  currentPath: string;
  currentRoute: RouteConfig | null;
  params: Record<string, string>;
  readonly searchParams: URLSearchParams;
}

interface PatternGroups {
  readonly pathname?: { readonly groups?: Record<string, string | undefined> };
}
interface PatternLike {
  exec(input: string): PatternGroups | null;
}
type PatternCtor = new (init: { pathname: string }) => PatternLike;

interface NavigateEventLike extends Event {
  readonly destination: { readonly url: string };
  readonly canIntercept?: boolean;
  readonly signal?: AbortSignal;
  intercept?(options: { handler: () => Promise<void> | void }): void;
}

interface NavigationResultLike {
  readonly finished?: Promise<unknown>;
}

interface NavigationLike extends EventTarget {
  navigate?(
    url: string,
    options?: { history?: 'auto' | 'push' | 'replace' },
  ): NavigationResultLike | undefined;
}

function resolveMode(mode: RouterMode): 'history' | 'hash' {
  if (mode !== 'auto') return mode;
  return typeof location !== 'undefined' && location.protocol === 'file:' ? 'hash' : 'history';
}

function unsafeProtocolMessage(protocol: string): string {
  return `Refusing navigation to unsafe protocol "${protocol}"`;
}

function assertSafeUrl(target: string): URL {
  if (
    typeof target !== 'string' ||
    target.trimStart().startsWith('//') ||
    target.trimStart().startsWith('/\\')
  ) {
    throw new Error(`Refusing protocol-relative navigation URL "${target}"`);
  }
  let url: URL;
  try {
    url = new URL(target, location.href);
  } catch {
    throw new Error(`Invalid navigation URL "${target}"`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(unsafeProtocolMessage(url.protocol));
  }
  if (url.origin !== location.origin) {
    throw new Error(`Refusing cross-origin navigation to "${target}"`);
  }
  return url;
}

function compileRoutes(
  routes: readonly RouteConfig[],
): Array<{ route: RouteConfig; pattern: PatternLike }> {
  const Ctor = (globalThis as unknown as { URLPattern?: PatternCtor }).URLPattern;
  if (typeof Ctor !== 'function') {
    throw new Error('URLPattern is required for the client router');
  }
  return routes.map((route) => ({ route, pattern: new Ctor({ pathname: route.path }) }));
}

function matchPath(
  compiled: ReadonlyArray<{ route: RouteConfig; pattern: PatternLike }>,
  pathname: string,
  origin: string,
): { route: RouteConfig; params: Record<string, string> } | null {
  for (const { route, pattern } of compiled) {
    const match = pattern.exec(`${origin}${pathname}`);
    if (!match) continue;
    const entries = new Map<string, string>();
    for (const [key, value] of Object.entries(match.pathname?.groups ?? {})) {
      if (
        value !== undefined &&
        !/^\d+$/.test(key) &&
        key !== '__proto__' &&
        key !== 'constructor' &&
        key !== 'prototype' &&
        !isForbiddenPropKey(key)
      ) {
        entries.set(key, value);
      }
    }
    const params = Object.assign(
      Object.create(null) as Record<string, string>,
      Object.fromEntries(entries),
    );
    return { route, params };
  }
  return null;
}

/**
 * Minimal browser-native client router for documentation-shell navigation.
 * Uses `window.navigation` when present and URLPattern for matching; rejects
 * non-http(s) navigation targets before touching history or location.
 */
export function createRouter(options: RouterOptions): RouterInstance {
  const mode = resolveMode(options.mode);
  const compiled = compileRoutes(options.routes);
  const nav = (globalThis as unknown as { navigation?: NavigationLike }).navigation;
  let disposed = false;
  let skipNextGuardHref: string | null = null;
  let currentPath = '';
  let currentRoute: RouteConfig | null = null;
  let params: Record<string, string> = {};
  let searchParams = new URLSearchParams();

  const addressFor = (url: URL): string => `${url.pathname}${url.search}${url.hash}`;

  const sync = (raw?: string): void => {
    const rawAddress = raw ?? `${location.pathname}${location.search}${location.hash}`;
    const url = new URL(rawAddress, location.href);
    const pathname = mode === 'hash' ? url.hash.slice(1) || '/' : url.pathname;
    const match = matchPath(compiled, pathname, url.origin);
    currentPath = rawAddress;
    currentRoute = match?.route ?? null;
    params = match?.params ?? {};
    searchParams = new URLSearchParams(url.search);
  };

  const notify = (): void => {
    if (disposed) return;
    try {
      void Promise.resolve(options.onChange?.()).catch((error: unknown) => {
        console.error('[router] onChange failed:', error);
      });
    } catch (error) {
      console.error('[router] onChange failed:', error);
    }
  };

  const runGuard = async (route: RouteConfig): Promise<boolean | string> => {
    if (!route.guard) return true;
    try {
      return await route.guard();
    } catch {
      location.reload();
      return false;
    }
  };

  const onNavigate = (event: Event): void => {
    const navigateEvent = event as NavigateEventLike;
    if (disposed) return;
    let destination: URL;
    try {
      destination = new URL(navigateEvent.destination.url);
    } catch {
      return;
    }
    if (destination.protocol !== 'http:' && destination.protocol !== 'https:') {
      event.preventDefault();
      return;
    }
    if (destination.origin !== location.origin) return;
    const pathname = mode === 'hash' ? destination.hash.slice(1) || '/' : destination.pathname;
    const match = matchPath(compiled, pathname, destination.origin);
    if (!match || typeof navigateEvent.intercept !== 'function') return;
    const skipGuard = skipNextGuardHref === destination.href;
    if (skipGuard) skipNextGuardHref = null;
    if (navigateEvent.canIntercept === false) return;
    navigateEvent.intercept({
      handler: async (): Promise<void> => {
        if (!skipGuard) {
          const result = await runGuard(match.route);
          if (disposed) return;
          if (result === false) throw new Error('Navigation rejected by route guard');
          if (typeof result === 'string') {
            await instance.replace(result);
            return;
          }
        }
        sync();
        notify();
      },
    });
  };

  const onPopState = (): void => {
    if (disposed) return;
    sync();
    notify();
  };

  const onHashChange = (): void => {
    if (mode !== 'hash' || disposed) return;
    sync();
    notify();
  };

  const commit = async (target: string, replace: boolean, hops = 0): Promise<void> => {
    const url = assertSafeUrl(target);
    const pathname = mode === 'hash' ? url.hash.slice(1) || '/' : url.pathname;
    const match = matchPath(compiled, pathname, url.origin);
    if (match) {
      const result = await runGuard(match.route);
      if (result === false) return;
      if (typeof result === 'string') {
        if (hops >= 8) throw new Error('Too many router guard redirects');
        await commit(result, replace, hops + 1);
        return;
      }
    }
    if (nav && typeof nav.navigate === 'function') {
      skipNextGuardHref = url.href;
      const result = nav.navigate(url.href, { history: replace ? 'replace' : 'push' });
      if (result && typeof result.finished?.then === 'function') {
        await result.finished.catch(() => undefined);
      }
      return;
    }
    const nextAddress =
      mode === 'hash'
        ? `${location.pathname}${location.search}${url.hash || '#'}`
        : addressFor(url);
    if (replace) history.replaceState(history.state, '', nextAddress);
    else history.pushState(history.state, '', nextAddress);
    sync(nextAddress);
    notify();
  };

  const instance: RouterInstance = {
    navigate: (path: string): Promise<void> => commit(path, false),
    replace: (path: string): Promise<void> => commit(path, true),
    dispose(): void {
      disposed = true;
      nav?.removeEventListener('navigate', onNavigate);
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', onHashChange);
    },
    get currentPath(): string {
      return currentPath;
    },
    get currentRoute(): RouteConfig | null {
      return currentRoute;
    },
    get params(): Record<string, string> {
      return params;
    },
    get searchParams(): URLSearchParams {
      return searchParams;
    },
  };

  if (nav) nav.addEventListener('navigate', onNavigate);
  window.addEventListener('popstate', onPopState);
  window.addEventListener('hashchange', onHashChange);
  sync();
  return instance;
}

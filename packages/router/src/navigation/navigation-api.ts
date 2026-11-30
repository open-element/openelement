/**
 * Navigation API driver: `window.navigation` is the platform's own navigation
 * surface and the only driver — A18-03 pilot P1 retired the History-API
 * fallback, so the browser floor is "engines with the Navigation API"
 * (ADR-0187; the qualified Chromium/Firefox/WebKit builds all ship it).
 * Programmatic commits ride navigation.navigate(); browser-driven navigations
 * arrive as navigate events the router can intercept.
 *
 * Hash mode is the same driver with fragment addressing: a router path maps to
 * `#<path>` on the way out and to `location.hash` on the way in (probe:
 * fragment navigation is an interceptable navigate event with `hashChange:
 * true` in all three qualified engines). The driver still writes the address
 * bar through the platform for both modes.
 */
import type { NavigationAdapter, NavigationCommitOptions } from './adapter.ts';

/** Router-space path → browser URL: hash mode rides the URL fragment. */
function toBrowserUrl(mode: 'history' | 'hash', path: string): string {
  if (mode !== 'hash') return path;
  return '#' + (path.startsWith('#') ? path.slice(1) : path);
}

/** Has this destination's fragment the shape of a router path (`#/…`) or the empty root? */
function isHashRouteFragment(hash: string): boolean {
  return hash === '' || hash.startsWith('#/');
}

export function createNavigationApiAdapter(mode: 'history' | 'hash'): NavigationAdapter {
  const routePath = (destination: URL): string => {
    if (mode === 'hash') return destination.hash.replace(/^#/, '') || '/';
    return destination.pathname + destination.search;
  };

  return {
    async navigate(path: string, options: NavigationCommitOptions): Promise<void> {
      // NavigationResult.finished is optional in the platform type; awaiting
      // undefined lands immediately — the same observable contract as the
      // inline await this driver extracted from client-router.
      await navigation.navigate(toBrowserUrl(mode, path), {
        history: options.replace ? 'replace' : 'push',
        info: options.info,
      }).finished;
    },

    rewrite(path: string): void {
      // The raw history write is deliberate: the router arms its restore
      // marker before this call, and the navigate event the write fires is
      // how the vetoed traverse gets superseded (#1036) — a
      // navigation.navigate() here would be a second full commit instead.
      // Both modes ride it: a hash-only replaceState is still a same-document
      // navigate event (probed in all three qualified engines).
      history.replaceState(null, '', toBrowserUrl(mode, path));
    },

    current(): string {
      if (mode === 'hash') return location.hash.replace(/^#/, '') || '/';
      return location.pathname + location.search;
    },

    routePath,

    hrefFor(path: string): string {
      return new URL(toBrowserUrl(mode, path), location.href).href;
    },

    isRouteNavigation(destination: URL): boolean {
      if (mode !== 'hash') return true;
      return isHashRouteFragment(destination.hash);
    },

    onNavigate(handler: (event: NavigateEvent) => void): () => void {
      navigation.addEventListener('navigate', handler);
      return () => navigation.removeEventListener('navigate', handler);
    },
  };
}

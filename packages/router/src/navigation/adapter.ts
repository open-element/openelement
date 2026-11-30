import { createNavigationApiAdapter } from './navigation-api.ts';

/**
 * Browser navigation driver seam for the client router.
 *
 * The Navigation API (`window.navigation`) is the platform's own navigation
 * surface and the only driver (A18-03 pilot P1 — use the platform). There is
 * no History-API fallback: the effective browser floor is "engines with the
 * Navigation API", the same native-only stance ADR-0154 takes for URLPattern
 * (ADR-0188 records the floor and the probe evidence). The router keeps route
 * matching, guards and its navigation state machine; the driver owns only how
 * the address bar moves and which events announce browser-driven navigations.
 *
 * Paths cross this seam in router space: hash-mode drivers translate to/from
 * the URL fragment themselves, so callers never see the `#` prefix.
 */

/** Options for a router-initiated navigation commit. */
export interface NavigationCommitOptions {
  /** Replace the current history entry instead of pushing a new one. */
  replace: boolean;
  /** Driver pass-through marker identifying the router's own navigations. */
  info?: unknown;
}

/**
 * Driver backed by the Navigation API (`window.navigation`). One driver serves
 * both router modes: history mode addresses the document path, hash mode the
 * URL fragment.
 */
export interface NavigationAdapter {
  /** Commit a router-initiated navigation; resolves once it has landed. */
  navigate(path: string, options: NavigationCommitOptions): Promise<void>;
  /**
   * Rewrite the live history entry in place (guard-veto restore). The raw
   * history write is the point: the navigate event it fires is how the
   * vetoed traverse gets superseded (#1036).
   */
  rewrite(path: string): void;
  /** The current address in router space (pathname+search; hash path for hash mode). */
  current(): string;
  /** Router-space path of a browser URL destination (hash path for hash mode; '/' for an empty fragment). */
  routePath(destination: URL): string;
  /**
   * Absolute browser href of a router-space path — the identity the
   * guard-veto restore marker compares against the navigate event's already
   * resolved destination URL.
   */
  hrefFor(path: string): string;
  /**
   * Does a browser-driven navigate to `destination` belong to the router?
   * History mode always does (routing lives in pathname+search; the router's
   * own fragment rule filters fragment-only navigations). Hash mode does only
   * for a destination in the current document — pathname+search identify the
   * document, only the fragment may differ — whose fragment is a router path
   * (`#/…`) or empty (the root route). Any other fragment is an in-page anchor
   * and stays browser-owned (native scroll, no guard, no rematch), and a
   * destination on another document is a real document navigation even when
   * its fragment is route-shaped (`/other`, `/other#/a`).
   */
  isRouteNavigation(destination: URL): boolean;
  /** Subscribe to navigate events; returns the unsubscribe disposer. */
  onNavigate(handler: (event: NavigateEvent) => void): () => void;
}

/** Create the driver for `mode` (the router's history/hash addressing shape). */
export function createNavigationAdapter(mode: 'history' | 'hash'): NavigationAdapter {
  return createNavigationApiAdapter(mode);
}

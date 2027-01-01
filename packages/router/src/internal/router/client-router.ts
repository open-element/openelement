/**
 * @openelement/router/internal/router/client-router - URLPattern/URLPatternRouter client router.
 *
 * Supports history (pathname+search addressing), hash (fragment addressing),
 * and auto-detection modes. URLPattern owns pathname grammar; URLPatternRouter
 * owns declaration order, separate query/captures, and HTTP policy. There are
 * no client-local route grammars or compatibility matchers: browser navigation
 * and the other route consumers share one semantic owner. The address-bar
 * transport is the Navigation-API driver (navigation/adapter.ts): this file
 * never calls history.pushState/popstate plumbing directly, and requires
 * a browser with the Navigation API.
 */
import { createNavigationAdapter, type NavigationAdapter } from '../../navigation/adapter.ts';
import { NavigationState, type NavigationTicket } from './navigation-state.ts';
import {
  parseInputUrl,
  type RouteMatch,
  type RouteRecord,
  URLPatternRouter,
} from './url-pattern-router.ts';

const ERROR_PREFIX = '[openElement]';
const log = {
  error: (...args: unknown[]) => console.error('[router]', ...args),
};

/** Navigation strategy: the History API ('history'), the URL hash ('hash'), or file-protocol auto-detection ('auto'). */
export type RouterMode = 'history' | 'hash' | 'auto';

/**
 * One client route: a {@link RouteRecord} plus the custom element `tagName`
 * SPA mode instantiates for it and an optional `guard` that may veto the
 * navigation by returning `false` or a redirect path.
 */
export interface RouteConfig extends RouteRecord {
  /** Custom element tag to instantiate directly in SPA mode. */
  tagName: string;
  guard?: () => Promise<boolean | string>;
}

interface RouterOptions {
  mode: RouterMode;
  routes: RouteConfig[];
  /** Called after navigation or browser history/hash changes update the current match. */
  onChange?: () => void | Promise<void>;
  /** Invalidate pending execution as soon as a newer navigation owns intent. */
  onPending?: () => void;
  /**
   * Opt in to wrapping the render step of every navigation in
   * document.startViewTransition when the platform offers it (the animation
   * itself is user CSS via ::view-transition-* — the framework ships zero
   * animation code). Default off, NAMED DEVIATION from #1561's
   * wrap-by-default ruling — verified cross-engine platform behavior
   * (2026-10-08, Chromium 147 / Firefox Nightly / WebKit 26.4, deterministic
   * three-engine browser probe): an anchor activation whose input burst
   * begins while a same-document view transition is active is suppressed —
   * the pointerdown reaches the page, but the navigation never starts, and
   * a synchronous skipTransition() in that same burst cannot rescue it. In
   * headed browsers the window is one short animation; in test/automation
   * contexts transitions can linger far longer, so default-on would eat
   * real user clicks (fast double-navigation) and every headless e2e
   * consumer. Flip the default when engines let an input burst that begins
   * during an active transition navigate (the engine-matrix test in
   * router-browser.test.ts is the retirement probe — its suppressed-click
   * leg goes red the day an engine changes this).
   */
  viewTransitions?: boolean;
}

/**
 * A live client router: the navigation entry points, the current match
 * (`currentPath`/`currentRoute`/`params`/`searchParams`), and `dispose()` to
 * release its listeners.
 */
export interface RouterInstance {
  navigate(path: string): Promise<void>;
  replace(path: string): Promise<void>;
  dispose(): void;
  currentPath: string;
  currentRoute: RouteConfig | null;
  params: Record<string, string>;
  readonly searchParams: URLSearchParams;
}

const MAX_GUARD_REDIRECTS = 10;

/** The matcher surface a client route list compiles to: matching, resolution and candidate count. */
export type CompiledRouteMatcher = Pick<
  URLPatternRouter<RouteConfig>,
  'match' | 'resolve' | 'candidateCount'
>;

// ─── Internal helpers ─────────────────────────────────────────────

function resolveMode(mode: RouterMode): 'history' | 'hash' {
  if (mode === 'auto') {
    // detect file:// protocol for local dev; use hash routing
    return typeof location !== 'undefined' && location.protocol === 'file:' ? 'hash' : 'history';
  }
  return mode;
}

/** Match a route through the canonical URLPatternRouter. */
export function matchRoute(
  pathname: string,
  search: string,
  routes: RouteConfig[],
): RouteMatch<RouteConfig> | null {
  return matcherFor(routes).match(pathname, search);
}

/**
 * Compile a client route list into the canonical {@link URLPatternRouter}
 * matcher, with no router instance attached.
 */
export function compileRouteMatcher(routes: RouteConfig[]): CompiledRouteMatcher {
  return new URLPatternRouter(routes);
}

const compiledMatchers = new WeakMap<RouteConfig[], CompiledRouteMatcher>();

function matcherFor(routes: RouteConfig[]): CompiledRouteMatcher {
  let matcher = compiledMatchers.get(routes);
  if (!matcher) {
    matcher = compileRouteMatcher(routes);
    compiledMatchers.set(routes, matcher);
  }
  return matcher;
}

// ─── createRouter ─────────────────────────────────────────────────

/**
 * Create the client-side SPA router for `options.mode` over `options.routes`:
 * it matches through the shared URLPatternRouter, owns its navigation listeners
 * and history/hash state, and reports every committed navigation through
 * `onChange`.
 */
export function createRouter(options: RouterOptions): RouterInstance {
  const mode = resolveMode(options.mode);
  const { routes } = options;
  const routeMatcher = matcherFor(routes);

  let currentPath = '';
  let currentRoute: RouteConfig | null = null;
  let currentParams: Record<string, string> = Object.create(null);
  let currentSearchParams = new URLSearchParams();
  const checkedNavigation = Object.freeze({});
  // The navigation state machine owns every cross-flow invariant: ticket
  // ownership (#1023 latest-wins), browser-landing dedup, the one-shot
  // guard-veto restore marker (#1036) and disposal. See navigation-state.ts.
  const navigationState = new NavigationState();
  const streamControlKey = Symbol.for('openelement.stream-control.v1');
  const adapter: NavigationAdapter = createNavigationAdapter(mode);

  // View Transitions are progressive enhancement (P1 — use the platform),
  // opt in via options.viewTransitions (see RouterOptions for the named
  // deviation and its retirement probe). The framework ships zero animation
  // code — the transition visuals are user CSS.
  const canViewTransition =
    options.viewTransitions === true &&
    typeof document !== 'undefined' &&
    typeof document.startViewTransition === 'function';

  function resolveTarget(url: URL): RouteMatch<RouteConfig> | null {
    const resolution = routeMatcher.resolve(url);
    return resolution.kind === 'match' ? resolution : null;
  }

  function routeUrl(path: string): URL {
    // History mode addresses pathname+search, so `path` arrives as a bare
    // pathname string; route-table's parseInputUrl owns what such a string
    // denotes (a leading `//` stays a path) and is applied here against the
    // live document so the real origin survives. Absolute URLs and relative
    // references still resolve against location.href exactly as before.
    if (mode === 'history') return parseInputUrl(path, location.href);
    // Resolve against the document root with a path-relative prefix, so
    // leading slashes or backslashes in a hash route cannot form an authority.
    const base = new URL(location.href);
    base.pathname = '/';
    const relative = path.startsWith('/') ? `.${path}` : `./${path}`;
    return new URL(relative, base);
  }

  function rematch(raw = adapter.current()): void {
    const u = routeUrl(raw);
    const search = u.search;
    const matched = resolveTarget(u);

    currentPath = raw;
    currentRoute = matched?.route ?? null;
    currentParams = matched?.params ?? Object.create(null);
    currentSearchParams = matched?.searchParams ?? new URLSearchParams(search);
  }

  function notifyChange(): void {
    if (navigationState.disposed) return;
    // Outer try/catch catches synchronous throws from onChange().
    // Promise.resolve().catch() only handles async rejections; a sync throw
    // during argument evaluation would crash the router.
    try {
      const render = (): Promise<void> =>
        Promise.resolve(options.onChange?.()).catch((err) => {
          log.error('onChange failed:', err);
        });
      if (canViewTransition) {
        void document.startViewTransition(render).updateCallbackDone.catch((err) => {
          log.error('onChange failed:', err);
        });
        return;
      }
      void render();
    } catch (err) {
      log.error('onChange failed:', err);
    }
  }

  function retireOwnedStream(ticket: NavigationTicket): void {
    if (typeof document === 'undefined') return;
    const control = (document as unknown as Record<symbol, unknown>)[streamControlKey] as
      | { token: string; pending: boolean; cancel(): void }
      | undefined;
    if (!control || typeof control.token !== 'string' || typeof control.cancel !== 'function') {
      return;
    }
    navigationState.observeStream(control.token);
    if (!control.pending) {
      navigationState.settleStream(control.token);
    } else if (navigationState.retireStream(ticket, control.token)) {
      control.cancel();
    }
  }

  /**
   * Restore the entry the user came from after a guard vetoed a
   * browser-driven navigation. The vetoed entry is rewritten, not pushed
   * (#1036): pushing left the vetoed entry sitting directly below the
   * restored copy, so the next back re-landed on the vetoed URL and bounced
   * again, trapping every earlier entry behind the guard (the user could
   * never back out past the guard).
   */
  function restoreBlockedEntry(): void {
    // An intercepted traverse must be superseded by a real navigation to
    // leave the vetoed URL. history.replaceState fires a navigate event
    // (navigationType "replace") for it — in history mode and for a hash-only
    // fragment rewrite alike; the one-shot marker armed here lets
    // onNativeNavigate recognize that event as the router's own restore and
    // intercept it without rematch/notify, which is what supersedes the
    // in-flight traverse. The marker is armed as an absolute href so it
    // compares directly against the navigate event's already-resolved
    // destination URL.
    navigationState.armRestore(adapter.hrefFor(currentPath));
    adapter.rewrite(currentPath);
  }

  async function commitNavigation(
    path: string,
    navOptions: { replace: boolean; depth?: number; restoreOnBlock?: boolean },
    ticket: NavigationTicket,
  ): Promise<void> {
    if (navigationState.disposed) return;
    const depth = navOptions.depth ?? 0;
    if (depth > MAX_GUARD_REDIRECTS) {
      throw new Error(
        `${ERROR_PREFIX} Guard redirect limit exceeded while navigating to "${path}"`,
      );
    }

    // Run guard if we have a matching target route
    const u =
      mode === 'hash'
        ? routeUrl(adapter.routePath(new URL(adapter.hrefFor(path))))
        : routeUrl(path);
    if (mode === 'history') {
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        throw new Error(`${ERROR_PREFIX} Refusing navigation to unsafe protocol "${u.protocol}"`);
      }
      if (u.origin !== new URL(location.href).origin) {
        if (navOptions.replace) location.replace(u.href);
        else location.assign(u.href);
        return;
      }
    }
    const matched = resolveTarget(u);
    if (matched?.route.guard) {
      const result = await matched.route.guard();
      // Latest-wins (#1023): a newer navigation already owns the outcome; a
      // superseded guard resolution must not push state. Disposal supersedes
      // every outstanding ticket, so it needs no separate check (#1343).
      if (!navigationState.owns(ticket)) return;
      if (result === false) {
        if (navOptions.restoreOnBlock) {
          // Browser-driven navigation already landed on this URL (via a guard
          // redirect); restore the entry the user came from, same as the
          // direct block path in commitBrowserNavigation.
          restoreBlockedEntry();
        }
        return; // blocked
      }
      if (typeof result === 'string') {
        return commitNavigation(
          result,
          {
            replace: navOptions.replace,
            depth: depth + 1,
            restoreOnBlock: navOptions.restoreOnBlock,
          },
          ticket,
        );
      }
    }

    if (!navigationState.owns(ticket)) return;
    // The commit point is the navigate event: onPending fires when
    // onNativeNavigate intercepts it (the guard above already passed), so a
    // vetoed navigation cancels nothing.
    await adapter.navigate(path, {
      replace: navOptions.replace,
      info: checkedNavigation,
    });
  }

  function navigate(path: string): Promise<void> {
    // No onPending here: pending execution is cancelled at the ownership
    // point (guard passed, latest ticket held), never on a navigation attempt
    // a guard may still veto (#1343 review).
    return commitNavigation(path, { replace: false }, navigationState.issue('programmatic'));
  }

  function replace(path: string): Promise<void> {
    return commitNavigation(path, { replace: true }, navigationState.issue('programmatic'));
  }

  /**
   * Reconcile router state after the browser itself moved the history
   * pointer (back/forward buttons, direct hash edits). The landed URL
   * cannot be withheld the way commitNavigation withholds the address-bar
   * commit, so a rejected guard rewrites the landed entry back to the
   * previous URL, and a guard redirect replaces the landed entry with the
   * redirect target.
   *
   * Dedup of consecutive browser-driven navigate events landing on the same
   * URL so guards and onChange do not run twice for what is effectively a
   * single navigation is the machine's `isDuplicateLanding`/`recordLanding`
   * pair.
   */
  async function commitBrowserNavigation(ticket: NavigationTicket, landed: string): Promise<void> {
    if (navigationState.disposed) return;
    if (navigationState.isDuplicateLanding(landed)) return;
    try {
      const u = routeUrl(landed);
      const matched = resolveTarget(u);
      if (matched?.route.guard) {
        const result = await matched.route.guard();
        if (!navigationState.owns(ticket)) return;
        if (result === false) {
          // Blocked: restore the entry the user came from (see
          // restoreBlockedEntry for why this rewrites rather than pushes).
          restoreBlockedEntry();
          return;
        }
        if (typeof result === 'string') {
          // Latest-wins (#1023): a programmatic navigation committed while
          // the guard was pending already owns the outcome; the stale
          // redirect must not replaceState over it. The same ticket rides
          // along so the check keeps holding across the redirect target's own
          // guard await as well — a newer ticket still supersedes it there.
          if (!navigationState.owns(ticket)) return;
          await commitNavigation(
            result,
            {
              replace: true,
              depth: 1,
              restoreOnBlock: true,
            },
            ticket,
          );
          return;
        }
      }
      if (!navigationState.owns(ticket)) return;
      // Ownership point (see commitNavigation): the guard allowed this
      // traversal, so pending execution for the previous route is cancelled
      // now — and only now.
      retireOwnedStream(ticket);
      options.onPending?.();
      rematch(landed);
      notifyChange();
    } finally {
      // Track the committed URL (restored on block, replaced on redirect) so
      // only bursts landing on the same URL are deduped, not genuine retries.
      if (navigationState.owns(ticket)) navigationState.recordLanding(currentPath);
    }
  }

  function dispose(): void {
    if (navigationState.disposed) return;
    // Supersede every guard ticket issued before disposal — browser and
    // programmatic alike (they share one sequence); browser guards use the
    // same disposed check after each await.
    navigationState.dispose();
    unsubscribeDriver();
  }

  function onNativeNavigate(event: NavigateEvent): void {
    // Ownership before side effects: our own programmatic navigations opt
    // into SPA handling; browser-driven POST/fragment/reload default to the
    // browser. No onPending, no ticket bump, no intercept for those.
    const eventInfo = (event as NavigateEvent & { info?: unknown }).info;
    if (navigationState.restoreHref !== null) {
      // The navigate event fired by our own guard-veto replaceState: intercept
      // so the vetoed traverse stays superseded, but never rematch/notify —
      // the router state already describes the restored URL. A genuine
      // navigation clears a stale marker via the URL/type match.
      const navigationType = (event as NavigateEvent & { navigationType?: string }).navigationType;
      const restored = navigationState.consumeRestore({
        destinationHref: new URL(event.destination.url).href,
        navigationType,
        info: eventInfo,
      });
      if (restored) {
        event.intercept({ handler: () => {} });
        return;
      }
    }
    const isOwn = eventInfo === checkedNavigation;
    const target = new URL(event.destination.url);
    if (!isOwn) {
      // Native POST forms carry formData: leave to browser/server unless an
      // explicit action-navigation protocol claims them (none yet — the SPA
      // submit handler owns in-page actions via preventDefault, so no
      // navigate event fires there; this guard covers the rest).
      const formData = (event as NavigateEvent & { formData?: FormData | null }).formData;
      const eventMethod = (event as NavigateEvent & { method?: string }).method;
      if (formData != null || eventMethod === 'POST') return;
      // Reload defaults to the browser; app data refresh never poses as reload.
      const navigationType = (event as NavigateEvent & { navigationType?: string }).navigationType;
      if (navigationType === 'reload') return;
      if (mode === 'history') {
        // Fragment-only in history mode: preserve native scroll, don't cancel
        // unrelated navigations or run guard. The route lives in pathname +
        // search there, so a destination that only differs in the fragment
        // belongs to the browser.
        if (
          target.origin === location.origin &&
          target.pathname === location.pathname &&
          target.search === location.search
        )
          return;
      } else if (!adapter.isRouteNavigation(target)) {
        // Hash mode carries the route in the fragment of THIS document: a
        // same-document destination whose fragment is `#/…` (or empty = the
        // root route) is a router path, any other fragment is an in-page
        // anchor, and a destination on another document (`/other`,
        // `/other#/a`) is a real document navigation even when its fragment
        // is route-shaped (F-1, ADR-0188 D-3). Everything the driver does not
        // classify as a route stays with the browser: native scroll/document
        // load, no guard, no rematch, no onChange.
        return;
      }
    }
    // Firefox can emit a follow-up navigate with downloadRequest=null for
    // the same download anchor. Preserve the originating element's policy.
    const downloadLink = event.sourceElement?.hasAttribute('download') ?? false;
    const matched = resolveTarget(routeUrl(adapter.routePath(target)));
    // History mode intercepts only declared routes. Hash mode also owns an
    // unmatched same-document route destination: the fragment is already the
    // router's address space, so it must rematch to null and notify rather than
    // leaving router state stale after the browser URL changed. The adapter's
    // classification still excludes in-page anchors and other documents.
    const unmatchedHashRoute =
      matched === null && mode === 'hash' && adapter.isRouteNavigation(target);
    if (
      !event.canIntercept ||
      event.downloadRequest !== null ||
      downloadLink ||
      target.origin !== location.origin ||
      (matched === null && !unmatchedHashRoute)
    )
      return;
    const ticket = navigationState.issue('native');
    if (isOwn) {
      // The programmatic guard passed before this intercept; browser-driven
      // traversals still wait for commitBrowserNavigation's guard decision.
      retireOwnedStream(ticket);
      options.onPending?.();
    }
    event.signal.addEventListener(
      'abort',
      () => {
        // An aborted navigation request (a newer navigation superseded this one,
        // or the user moved on) retires its ticket: the intercept handler below
        // must not commit it.
        if (navigationState.owns(ticket)) navigationState.supersede();
      },
      { once: true },
    );
    event.intercept({
      handler: async () => {
        if (event.signal.aborted || !navigationState.owns(ticket)) return;
        const landed = adapter.routePath(target);
        if (isOwn) {
          navigationState.recordLanding(null);
          rematch(landed);
          notifyChange();
        } else {
          await commitBrowserNavigation(ticket, landed);
        }
      },
    });
  }

  // ─── Initialization ───────────────────────────────────────────

  // The Navigation-API driver announces browser-driven navigations as
  // interceptable navigate events. dispose() runs the disposer below.
  const unsubscribeDriver = adapter.onNavigate(onNativeNavigate);

  // Initial match
  rematch();

  return {
    navigate,
    replace,
    dispose,
    get currentPath(): string {
      return currentPath;
    },
    get currentRoute(): RouteConfig | null {
      return currentRoute;
    },
    get searchParams(): URLSearchParams {
      // Mutable interface over an immutable snapshot: every reader gets its
      // own copy, so user code can never rewrite the router's canonical
      // state behind the address bar.
      return new URLSearchParams(currentSearchParams);
    },
    get params(): Record<string, string> {
      // Same copy contract as searchParams above: every reader gets its own
      // copy, so user code can never rewrite the router's canonical match
      // state (a mutation used to stick, silently forking later navigations
      // that re-read currentParams).
      return { ...currentParams };
    },
  };
}

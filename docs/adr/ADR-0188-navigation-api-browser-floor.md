# ADR-0188: Navigation-API-only client-router transport and the browser floor

- Status: **ACCEPTED**
- Date: 2026-11-30
- Authority: Owner ruling on native Navigation API support, A18-03 pilot P1.

## Decision

**D-1. Use one transport.** `createNavigationAdapter(mode)` uses the Navigation API for both modes. A single event stream lets browser traversals and programmatic navigation share ordering, cancellation and guard handling. Subscription and commit require the native API.

**D-2. Translate hash addresses in the adapter.** The driver maps a path to `#<path>` for `navigation.navigate()` and reads the fragment for the current route and destinations. An empty fragment maps to `/`. Callers work with ordinary paths.

**D-3. Leave anchors and document navigation to the browser.** History mode routes on pathname and search. Fragment-only changes retain native scrolling. In hash mode, `isRouteNavigation` first requires the live origin, pathname and search. Only an empty fragment or `#/…` then identifies a route. A plain `#anchor` scrolls natively. From a different pathname, both `/other` and `/other#/a` load another document. These browser-owned navigations bypass interception, guards, rematching and `onChange`.

**D-4. Restore vetoed traversals once (#1036).** Before `adapter.rewrite` writes the current route with `history.replaceState`, the router arms a one-shot restore marker with the absolute URL from `adapter.hrefFor`. It intercepts the corresponding same-document `replace` event to supersede the vetoed traversal without rematching or notifying. The state machine owns the marker, deduplicates browser landings and lets the latest navigation win.

**D-5. Require engines with the Navigation API.** The [router runtime](../architecture/router-and-server-runtime.md) targets current Chromium, Firefox and WebKit with native support. As with [native URLPattern](./ADR-0154-alpha-baseline-removals.md), there is no polyfill or separate version guarantee.

**D-6. Keep the driver private.** Applications select `RouterMode` through `@openelement/router/router/client`. The adapter is internal and adds no transport dependency.

**D-7. Keep route policy in the framework.** The browser provides interceptable `navigate` events, `finished` and abort signals. The router owns matching, guards, redirects, disposal and mode semantics. A second transport would duplicate commit and recovery logic.

## Evidence

The 2026-11-30 pilot observed interceptable hash navigations and same-document replace events, including hash-only rewrites, on Chromium 147.0.7727.15, Firefox 148.0.2 and WebKit 26.4. The cross-document finding F-1 established why hash classification must check the document before interpreting the fragment.

Current coverage includes [destination classification](../../packages/router/__tests__/navigation-adapter.test.ts), [navigation events](../../packages/router/__tests__/client-router-navigation-api.test.ts), [guards](../../packages/router/__tests__/client-router-guards.test.ts) and [browser navigation](../../packages/router/__tests__/router-browser.test.ts).

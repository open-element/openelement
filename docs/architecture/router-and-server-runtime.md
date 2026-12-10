---
status: active
topic: Router and server runtime
summary: The application layer, the Vite adapter, the Nitro output path and the server contract boundary.
---

# Router and server runtime

The application layer (`@openelement/router`) owns pages, routes, loaders, actions,
and request orchestration. The Vite adapter
owns compilation and build integration; Nitro owns the supported Node and Workers
server output path. Element-local rendering mechanics do not leak into the
application layer's public contract.

## Precedents and deliberate differences

Island delivery. The `load`/`idle`/`visible`/`media`/`only` strategy vocabulary
deliberately follows Astro's `client:` directives — the scheduler's own comments
still read `client:load` and kin (`island-scheduler.ts`). The differences are
deliberate: an island is a standard Custom Element activated by the browser's
native upgrade mechanism, with no `<astro-island>` wrapper runtime; `visible`
locates islands with a deep, shadow-root-aware query because islands live inside
page-element DSD shadow roots (#562); and `media` gates delivery on a declarative
media-query match. Use `hydrate: 'none'` with `ssr: true` for a server-rendered
island without a client chunk.

Speculation rules. The nearest precedents are Astro's `clientPrerender`, which
drives Speculation Rules from its runtime prefetch machinery, and Next.js's
automatic prefetch/prerender of linked routes. The deliberate difference: with no
explicit patterns configured, the rules are derived from the route table at build
time by path depth — depth ≤ 1 prerenders (`/` at moderate eagerness, other paths
conservative), deeper paths prefetch with their sub-paths covered (#798) — and
there is no runtime middleware.

Critical assets. The nearest precedents are the named critical-rendering-path
pattern: Critters-style critical-CSS inlining and next/font font optimization.
The deliberate difference: one build-time serializer emits ordinary HTML head
resources — inlining and sanitization guards in a single pass, external
render-blocking resources rejected by default because a CDN is an operational
dependency — and adds no second rendering or client-runtime path.

## Client-router navigation transport and the browser floor

The client router's address-bar transport is the platform's Navigation API
(`window.navigation`) — one driver for both router modes. History mode addresses
the document path (pathname + search); hash mode addresses the URL fragment,
mapping router paths to `navigation.navigate('#…')` and back. A
fragment-carried route commit is an interceptable same-document navigation;
hash-mode classification requires destination-document identity (pathname and
search equal the live document's), so a same-origin link to another document
(`/other`, `/other#/a`) performs a real document navigation even when its
fragment is route-shaped. A non-route fragment (an in-page `#anchor`) stays
browser-owned, so its native scroll runs without a guard, rematch or `onChange`.
Route matching, guards and
the navigation state machine (latest-wins tickets, browser-landing dedup, the
guard-veto restore) remain framework-owned; the driver only moves the address
bar and announces browser-driven navigations.

The History-API fallback driver was retired by A18-03 pilot P1, so the effective
browser floor is **engines with the Navigation API** — the qualified
Chromium/Firefox/WebKit builds all ship it, and the same native-only stance
ADR-0154 already takes for `URLPattern`. An engine without the API fails at
router creation instead of degrading to a second transport; there is no polyfill.
The ruling, the measured engine surface and the pins (three-engine history and
hash rows, unchanged public API and payload) are recorded in
[ADR-0188](../adr/ADR-0188-navigation-api-browser-floor.md).

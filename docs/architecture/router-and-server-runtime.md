---
status: active
topic: Router and server runtime
summary: HTML-first application layer, HTTP and Hono layering, the Vite adapter, the Nitro output path and the server contract boundary.
---

# Router and server runtime

The application layer (`@openelement/router`) owns pages, routes, loaders, actions,
and request orchestration. The Vite adapter
owns compilation and build integration; Nitro owns the supported Node and Workers
server output path. Element-local rendering mechanics do not leak into the
application layer's public contract.

## HTML-first, HTTP and Hono layering

HTML is the product and HTTP is its transport. A managed page's first response
is a complete server-rendered document whose links and forms work before any
browser module loads; browser modules add progressive enhancement (P4). HTTP
fidelity — status codes, redirects, methods, cookies, caching, HEAD — is the
transport contract that keeps that journey reliable, not a product identity.

The public server boundary is WinterCG `fetch(Request): Promise<Response>` (P3).
Route Mode matching is framework-free; `@openelement/router/http` is pure,
optional WinterCG middleware that imports no framework; loaders, renderers and
the framework-neutral `createPageHandler` handler use OpenElement's
`{ request, params, searchParams, url }` route context. Outside the opt-in
`@openelement/router/hono` adapter subpath, no framework-specific context object
appears in the framework-neutral public contracts.

Hono `5.0.0` is a regular dependency of `@openelement/router` and the
replaceable internal default HTTP engine, not a public framework contract:

- The generated Framework Mode server runtime composes on Hono behind a thin
  WinterCG facade: Hono owns app composition, `notFound`, error handling and the
  built-in HTTP middleware (upstream `hono/cors`, `hono/secure-headers`,
  `hono/request-id`, `hono/logger`), while `_middleware.ts`, `middleware.use`,
  API handlers and authoring contracts keep the WinterCG
  `(request, next) => Response` / `(ctx) => Response` shapes. The entry's default
  export is a WinterCG handler with `.fetch(request, env?, platform?)`.
- The generated Native request-time entry (`dist/server/index.js`) default-exports
  the standard WinterCG fetch handler `(request, env?, platform?) => Response`,
  the same public boundary as explicit HTTP entries. Nitro routes call it as
  `serve(event.req, env, event.platform)`; the generated handler prefers Workers
  bindings from `request.runtime?.cloudflare?.env` over the passed `env` and
  forwards `platform` to the shared `openElementHandler`.
- An explicit HTTP application's documented default export is a plain WinterCG
  handler `(request: Request, env?, platform?) => Response`; the default examples
  export `toFetchHandler(app)` from `@openelement/router/hono` around a Hono app.
  A direct Hono app (or any `.fetch` framework) is an accepted escape hatch.
- `@openelement/router/hono` provides the optional adapters: `toFetchHandler(app)`
  (framework app → WinterCG handler), `toHonoHandler(handler)` (OpenElement
  handler → Hono route handler) and `createHonoAdapter(handler)` (plain WinterCG
  handler → Hono app for a host Hono router). `createPageHandler` itself returns
  the framework-neutral `HttpHandler`; a Hono host registers it with
  `toHonoHandler`.

The structural `.fetch` boundary keeps Hono replaceable: another `.fetch`
framework can be swapped in, and the optional Hono adapters plus the thin WinterCG
wrapper are deleted when the engine is replaced or when upstream/platform makes
the bridge unnecessary (P5). The
[ADR-0152 Current position](../adr/ADR-0152-product-router-and-alpha-convergence.md)
is the decision record; Beta 3 package topology and private Protocol inlining are
governed by [ADR-0205](../adr/ADR-0205-beta3-three-package-topology.md) and the
[Beta 3 locked specification](./beta3-spec.md). The built-in development listener
and Vite floor remain in force.

## Precedents and deliberate differences

Island delivery. The `load`/`idle`/`visible`/`media`/`only` strategy vocabulary
deliberately follows Astro's `client:` directives — the scheduler's own comments
still read `client:load` and kin (`island-scheduler.ts`). The differences are
deliberate: an island is a standard Custom Element activated by the browser's
native upgrade mechanism, with no `<astro-island>` wrapper runtime; `visible`
locates islands with a deep, shadow-root-aware query because islands live inside
page-element DSD shadow roots (#562); and `media` gates delivery on a declarative
media-query match. Use `hydrate: 'none'` for a server-rendered island without a
client chunk (`ssr` defaults to true for local islands).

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
for `URLPattern` applies. An engine without the API fails at
router creation instead of degrading to a second transport; there is no polyfill.
The ruling, the measured engine surface and the pins (three-engine history and
hash rows, unchanged public API and payload) are recorded in
[ADR-0188](../adr/ADR-0188-navigation-api-browser-floor.md).

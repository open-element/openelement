# ADR-0202: Beta 1 explicit HTTP entry, page handler, speculation headers and shared Protocol helpers

> **PARTIALLY SUPERSEDED（Beta 3，2026-12-27）**：Protocol 公开包部分已被
> [ADR-0205](./ADR-0205-beta3-three-package-topology.md) 取代（私有化内嵌）；
> WinterCG HTTP 边界与显式 HTTP 入口继续有效。

- Status: ACCEPTED
- Date: 2026-12-22

## Decision — HTTP application entry

OpenElement is HTML-first, not HTTP-first. The product promise is a complete
server-rendered HTML document that works with links and forms before any
browser module loads; browser modules add progressive enhancement. HTTP is the
transport for that first response and for form posts, not the product identity.
Explicit routes exist so an application can serve that HTML without the Native
compiler or file-based scanning. They are not a second self-built HTTP
framework.

The public HTTP boundary stays pure WinterCG: `fetch(Request): Promise<Response>`.
Hono is a regular dependency of `@openelement/router` and a replaceable
internal default engine / optional adapter, not part of OpenElement's public
contracts. The default explicit HTTP entry exports a thin
`(request, env?, platform?) => Response` handler; Hono can flow inside that
handler, while an application may also bring its own Hono app or any `.fetch`
framework. Outside the opt-in `@openelement/router/hono` adapter subpath, no
Hono `Context` or other framework type appears in a public signature.
`@openelement/router/http` remains the pure-fetch, framework-free
middleware layer; the dispatch boundary is structural (a framework app is an
object with `.fetch`), so Hono can be replaced later without changing it.

`@openelement/router/vite/http` is a public subpath. It exports `httpApp(options)`
and `HttpAppOptions`: `server` (module path, relative to the Vite root), optional
`client` (one module path, or a list of page module paths referenced with `?url`),
optional `stylesheet` and optional public `prerender` paths. `httpApp` is the one
Vite plugin for an explicit HTTP application across `oe dev`, `oe build` and
`oe start`. The default export is a plain WinterCG handler
`(request, env?, platform?) => Response`, for example `export default
toFetchHandler(app)` from `@openelement/router/hono` when a Hono app owns
routing internally. A framework app object exposing `.fetch` (a Hono app
exported directly, or any `.fetch` framework) is also accepted as an escape
hatch. `httpApp` calls both a plain handler and a `.fetch` app as
`(request, env, platform)` in development, production dispatch and prerender;
there is no event-object shape. Environment and platform follow the host:
development and `oe start` forward the process environment, prerender passes
the `OPEN_ELEMENT_SSG_CONTEXT` marker, and a Nitro route forwards `context.env`
and `context.platform`. The built `dist/server/index.js` default export remains
the application's own default export. `httpApp` emits the server entry and
declared browser entries for production and leaves routing, rendering and
serialization to the application. It does not scan Native route files or load
the Compiler.

`@openelement/router/document` additionally exports `createPageHandler(page,
options)` and `PageHandlerOptions<Data>`. `createPageHandler` returns the
framework-neutral `HttpHandler` type from `@openelement/router/http`:
`(request, route) => Response`. It has no Hono type in its public signature.
The handler resolves one page through the shared server page projector:
optional `load` data, `layouts` (outermost first) and `render`. The loader keeps
its `(request, route)` signature; the host supplies `route` as `{ params,
searchParams, url }` and loads/renderers keep OpenElement's request context.
A plain WinterCG host registers the handler directly (for example through
`createRouteMiddleware`). A Hono host wraps it with `toHonoHandler(handler)`
from `@openelement/router/hono`, which derives the same `route` from Hono's
context (`c.req.raw`, `c.req.param()`, `new URL(c.req.url).searchParams` and
that `url`) without exposing `Context` to the page handler or loader. A loader
that returns a complete `Response` bypasses page rendering. Otherwise the
application's `render` receives the final view, the resolved `Document` and
the page context, and returns the HTML body. Client scripts in the resolved
document are descriptors the renderer emits with its own attribute escaping.
Serialization and DOM adoption remain the application renderer's
responsibility; this does not revive the retired framework Lit adapter in
[ADR-0152](./ADR-0152-product-router-and-alpha-convergence.md). There is one
framework-neutral handler shape, not a polymorphic Request-or-Context handler.

`@openelement/router/http` stays minimal and framework-free: pure WinterCG fetch
middleware (`createRouteMiddleware`, `HttpHandler`, `HttpRouteContext`,
`HttpRouteRecord`) that imports no Hono and composes on any host. The
`@openelement/router/hono` subpath provides the thin optional adapters:
`toHonoHandler(handler: HttpHandler): Handler` mounts an OpenElement handler on
a Hono route; `toFetchHandler(app): WinterCgHandler` turns a Hono app (or any
`.fetch` app) into the thin `(request, env?, platform?) => Response` entry
handler; `createHonoAdapter(handler)` wraps a plain WinterCG handler in a Hono
app for host mounting. The generated Framework Mode runtime also composes on
Hono internally behind its WinterCG facade, as amended in ADR-0152; its
generated request-time entry (`dist/server/index.js`) default-exports the same
standard `(request, env?, platform?) => Response` handler, with no separate
event-object shape.

Development and production use the same declared server module and the project's
Vite configuration, including a same-origin absolute `base`. `prerender` accepts
only clean public paths; the built handler is called anonymously and must return
a complete 200 HTML `Response` with `Cache-Control: public` and no other headers.
Any other result fails the build instead of writing a guessed static file.

## Decision — speculation rules as shared files

`speculation: 'headers'` is accepted by the config file and SSG options. For a
root-hosted static build it emits one shared `/speculation-rules.json` and the
Pages `_headers` rule (`Speculation-Rules: "/speculation-rules.json"`) instead of
an inline `<script type="speculationrules">`. `true` keeps inline emission and
`false` or omission disables rules. The build reserves both filenames, requires
at least one static page and a root `base`, and rejects missing, conflicting or
changed generated rules. Other hosts must send the equivalent
`Speculation-Rules` header on HTML and serve the rules file as
`application/speculationrules+json`.

## Decision — Protocol is the shared dependency-safe home

`@openelement/protocol` owns the helpers shared by Router, Element and Compiler:
`escapeHtml`, `escapeAttr`, `DANGEROUS_KEYS`, `isDangerousKey`, `isValidTagName`,
`normalizeSeparators`, `formatError`, `ProjectableCompilerDiagnostic` and
`compilerDiagnosticsToEnvelopes` are public from its root and relevant subpaths.
Each has one definition and one owner; `@openelement/element` keeps re-exports at
its existing paths so the move is source-compatible. This lets Router and
Compiler use the same escaping, prototype-key rejection and diagnostic
projection without loading Element's runtime kernel or keeping near-duplicate
predicates.

## Consequences

- Explicit HTML and Lit applications can install Protocol + Router (+ Vite,
  and Hono for their own direct imports) without Element or Compiler; Hono is
  a regular Router dependency. Native applications keep the Compiler path
  documented in [ADR-0203](./ADR-0203-beta1-optional-framework-peers-and-vite-floor.md).
- The first response is a complete HTML document that works with scripts
  disabled; browser modules are progressive enhancement. Explicit routes are
  an HTML-first entry, not an HTTP-first product identity.
- WinterTC remains the only public HTTP boundary (`fetch(Request):
  Promise<Response>`). Hono is an internal default engine / optional adapter;
  outside the opt-in `@openelement/router/hono` adapter subpath, no Hono
  `Context` or `Handler` type appears in a public signature. `createPageHandler`
  returns the framework-neutral `HttpHandler`; loaders and
  renderers keep OpenElement's `{ request, params, searchParams, url }`
  context. Route Mode matching and `@openelement/router/http` stay
  framework-free, and the structural `.fetch` adapter leaves room to replace
  Hono later.
- The application controls its document serialization and HTML; Router provides
  the resolved document meaning and the request-time helper, not a new template
  language or renderer. In the documented default engine, Hono owns routing,
  middleware, `notFound`, redirects, cache headers and streaming; a plain
  WinterCG app or another `.fetch` framework owns those surfaces instead.
- Root-hosted Pages builds that choose `'headers'` must reserve
  `/speculation-rules.json` and `_headers` and deploy with header processing;
  other hosts implement the two header mappings themselves. Inline rules remain
  the default `true` behavior.
- Moving helpers to Protocol adds public exports; existing Element imports remain
  valid. The public-interface snapshot, API reference and consumer tests are the
  authority for the exported names.

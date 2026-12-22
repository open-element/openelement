# ADR-0202: Beta 1 explicit HTTP entry, page handler, speculation headers and shared Protocol helpers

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

Hono is the default HTTP framework for explicit HTTP applications. It is a
mature upstream project and a regular dependency of `@openelement/router`.
OpenElement keeps a thin, optional WinterCG layer (`@openelement/router/http`)
for applications that choose it or skip Hono; routing, middleware, `notFound`
and cache headers in the default path are Hono's own. The dispatch boundary is
structural (a framework app is an object with `.fetch`), so Hono can be
replaced later without changing the entry contract.

`@openelement/router/vite/http` is a public subpath. It exports `httpApp(options)`
and `HttpAppOptions`: `server` (module path, relative to the Vite root), optional
`client` (one module path, or a list of page module paths referenced with `?url`),
optional `stylesheet` and optional public `prerender` paths. `httpApp` is the one
Vite plugin for an explicit HTTP application across `oe dev`, `oe build` and
`oe start`. The application's default export may be a Hono app (`export default
app` from `new Hono()`, i.e. an object with `.fetch`), which is the default and
documented form, or the optional plain `({ req, env, platform }) => Response`
WinterCG handler. `httpApp` calls a Hono app through `app.fetch(request, env,
platform)` in development, production dispatch and prerender, and calls a plain
handler with the same three-field event. Environment and platform follow the
host: development and `oe start` forward the process environment, prerender
passes the `OPEN_ELEMENT_SSG_CONTEXT` marker, and a Nitro route forwards
`context.env` and `context.platform`. The built `dist/server/index.js` default
export remains the application's own default export. `httpApp` emits the
server entry and declared browser entries for production and leaves routing,
rendering and serialization to the application. It does not scan Native route
files or load the Compiler.

`@openelement/router/document` additionally exports `createPageHandler(page,
options)` and `PageHandlerOptions<Data>`. `createPageHandler` returns a Hono
handler (typed from `hono`) registered directly as a route handler, for example
`app.get('/', createPageHandler(list, options))` or `app.post('/edit', ...)`.
The handler resolves one page through the shared server page projector:
optional `load` data, `layouts` (outermost first) and `render`. The loader keeps
its `(request, route)` signature; `route` is derived from the Hono context
(`c.req.raw`, `c.req.param()`, `new URL(c.req.url).searchParams` and that
`url`). A loader that returns a complete `Response` bypasses page rendering.
Otherwise the application's `render` receives the final view, the resolved
`Document` and the page context, and returns the HTML body. Client scripts in
the resolved document are descriptors the renderer emits with its own attribute
escaping. Serialization and DOM adoption remain the application renderer's
responsibility; this does not revive the retired framework Lit adapter in
[ADR-0152](./ADR-0152-product-router-and-alpha-convergence.md). No polymorphic
Request-or-Context handler is accepted: one handler shape, one framework.

`@openelement/router/http` stays minimal and optional: pure WinterCG fetch
middleware (`createRouteMiddleware`, `HttpHandler`, `HttpRouteContext`,
`HttpRouteRecord`) for applications that skip Hono or mount on another host.
It imports no framework and is not the default. The `@openelement/router/hono`
subpath (`createHonoAdapter`) remains for mounting a plain WinterCG handler in
a consumer's Hono app. The generated Framework Mode runtime composes on Hono
internally behind its WinterCG facade, as amended in ADR-0152.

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
- WinterTC remains the dispatch boundary (`fetch(Request): Promise<Response>`).
  A Hono `Context` appears only at the Hono route-handler boundary:
  `createPageHandler` returns a Hono `Handler`, while loaders and renderers
  keep OpenElement's `{ request, params, searchParams, url }` context. Route
  Mode matching and `@openelement/router/http` stay framework-free, and the
  structural `.fetch` adapter leaves room to replace Hono later.
- The application controls its document serialization and HTML; Router provides
  the resolved document meaning and the request-time helper, not a new template
  language or renderer. Hono owns the default routing, middleware, `notFound`,
  redirects, cache headers and streaming response surface.
- Root-hosted Pages builds that choose `'headers'` must reserve
  `/speculation-rules.json` and `_headers` and deploy with header processing;
  other hosts implement the two header mappings themselves. Inline rules remain
  the default `true` behavior.
- Moving helpers to Protocol adds public exports; existing Element imports remain
  valid. The public-interface snapshot, API reference and consumer tests are the
  authority for the exported names.

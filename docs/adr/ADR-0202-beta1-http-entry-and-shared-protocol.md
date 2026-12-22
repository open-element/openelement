# ADR-0202: Beta 1 explicit HTTP entry, page handler, speculation headers and shared Protocol helpers

- Status: ACCEPTED
- Date: 2026-12-22

## Decision — HTTP application entry

`@openelement/router/vite/http` is a public subpath. It exports `httpApp(options)`
and `HttpAppOptions`: `server` (module path, relative to the Vite root), optional
`client` (one module path, or a list of page module paths referenced with `?url`),
optional `stylesheet` and optional public `prerender` paths. `httpApp` is the one
Vite plugin for an explicit HTTP application across `oe dev`, `oe build` and
`oe start`. It invokes the application's default `({ req, env? }) => Response`
handler in development, emits the server entry and declared browser entries for
production, and leaves routing, rendering and serialization to the application.
It does not scan Native route files or load the Compiler.

`@openelement/router/document` additionally exports `createPageHandler(page,
options)` and `PageHandlerOptions<Data>`. The handler resolves one page through
the shared server page projector: optional `load` data, `layouts` (outermost
first) and `render`. A loader that returns a complete `Response` bypasses page
rendering. Otherwise the application's `render` receives the final view, the
resolved `Document` and the page context, and returns the HTML body. Client
scripts in the resolved document are descriptors the renderer emits with its own
attribute escaping. Serialization and DOM adoption remain the application
renderer's responsibility; this does not revive the retired framework Lit
adapter in [ADR-0152](./ADR-0152-product-router-and-alpha-convergence.md).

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

- HTTP and Lit applications can install Protocol + Router (+ Vite) without
  Element or Compiler; Native applications keep the Compiler path documented in
  [ADR-0203](./ADR-0203-beta1-optional-framework-peers-and-vite-floor.md).
- The application controls its document serialization and HTML; Router provides
  the resolved document meaning and the request-time helper, not a new template
  language or renderer.
- Root-hosted Pages builds that choose `'headers'` must reserve
  `/speculation-rules.json` and `_headers` and deploy with header processing;
  other hosts implement the two header mappings themselves. Inline rules remain
  the default `true` behavior.
- Moving helpers to Protocol adds public exports; existing Element imports remain
  valid. The public-interface snapshot, API reference and consumer tests are the
  authority for the exported names.

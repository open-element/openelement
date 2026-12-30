# @openelement/protocol

**Workspace-private cross-system contracts and tiny pure predicates for the openElement framework**:
server JSX lowering types, generated host markers, error codes, admission descriptors, and policy
constants. Zero dependencies by charter — every module is importable inside the workspace
by the compiler, the runtime, and the build adapters without dragging any of them into the
others' graphs.

> **Private package — not published or installable in Beta 3.** `@openelement/protocol` is a
> workspace source package (`"private": true`). Since `1.0.0-beta.3` its compiled modules are
> inlined into `@openelement/element` under `./internal/_protocol/*`
> ([ADR-0205](../../docs/adr/ADR-0205-beta3-three-package-topology.md)). Do not add
> `@openelement/protocol` to an application or library dependency list and do not import its
> subpaths; installable consumers use the public re-exports on
> `@openelement/element`, `@openelement/router` and their public entries.

## What consumers use instead

The contracts here are re-exported by the public packages that own them:

- `@openelement/element` — diagnostic envelope/report types and builders
  (`DiagnosticEnvelope`, `DiagnosticReport`, `diagnosticReport`,
  `compilerDiagnosticsToEnvelopes`, `errorToEnvelope`, `serializeDiagnosticReport`),
  `errorCodes`, signal contracts, island/framework option types, and the
  `trustedHtml`, URL and error contracts.
- `@openelement/router` — route/action/head contracts (`PageHead`, `PageProps`,
  `LoaderContext`, `ActionContext`, `ActionFailure`, `ErrorBoundaryProps`, `Form`,
  `redirect`, `fail`, `notFound`, `json`) plus `@openelement/router/http`,
  `/middleware`, `/client` and `/vite` contracts.
- `@openelement/oros` — its own independent public entries; it does not expose
  protocol subpaths either.

Build failures on the public channels carry `openelement.diagnostics/1` reports;
consume them from `@openelement/element`, as described in
[the shared development contract](../../docs/agent-contract.md#reading-build-failures-the-diagnostics-envelope-1612)
and the [Error Codes](https://openelement.org/errors/) reference.

## Internal workspace role

Everything here is declarative or a pure predicate: no DOM, no Node APIs, no I/O. Modules at this
layer sit at the base of the module graph so the compiler, the Element runtime and the Router build
adapters can share one definition without importing each other. The internal module groups are:
`app-model`, `client-assets`, `data`, `diagnostics`, `errors`, `forbidden-sinks`, `framework`,
`island`, `manifest`, `module-descriptors`, `module-vocabulary`, `part-program`, `policy`,
`registry-markers`, `render`, `runtime`, `server-only`, `signal`, `ssg`, `stream-frame-policy`,
`style-sheet` and `void-tags`. Its compiled output is inlined into Element by
`tools/lib/packed-private-inline.ts`; Router's packed imports resolve to Element's
`./internal/_protocol/*` entries.

## License

MIT

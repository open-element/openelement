---
status: active
topic: Production browser entry applicability
summary: What counts as a production browser entry, how the emitted graph is observed, and where coverage requires an explicit candidate receipt.
---

# Production browser entry applicability

> **Tooling note (2026-12-22).** The standalone `vp run --no-cache test:p1` task
> and the standalone browser-entry-graph checker (with its reader) were removed
> in the Beta 1 tooling reduction. The Router client build still writes the
> report-only observer artifact
> `<outDir>/client/.vite/oe-browser-entry-graph.json`, and the Router tests and
> browser fixtures that read it remain; no standalone graph verdict gate exists.
> Current CI/test commands: base CI `e2e` builds the site and runs the Chromium
> site E2E, `test` runs the Element/Router browser suites, and `e2e-full` (full
> qualification) runs the three-engine site E2E, Element full matrix, fixture
> gates and Nitro proofs. The historical applicability record and measurements
> below are retained; its `test:p1` and checker commands are retired.

The browser-entry graph reports whether a module from the `hono` package is
rendered into a chunk reachable from a production browser entry or island
activation root. The Router client build writes the entry graph under
`<outDir>/client/.vite/oe-browser-entry-graph.json`; the observer and evaluator
live under `packages/router/src/vite/internal/browser-entry-graph*.ts`. Release
evidence separately names every applicable build and explains any omission.
[Runtime qualification](./compiler-and-element-runtime.md#qualification)

## Applicable builds

| Build | Coverage responsibility |
| --- | --- |
| Site | Base CI `e2e` rebuilds the website and runs the Chromium site E2E; full qualification `e2e-full` runs the three-engine site E2E. The standalone `test:p1` graph gate is retired; the observer artifact is report-only. |
| Packed starter and external application consumers | Check the graph of the actual independent app build. Keep the temporary artifact long enough to inspect it. A source build in the monorepo does not establish the packed app's resolution graph. |
| Router fixture apps | Native Framework, Request Time, UI Dogfood, UnoCSS and the light probe in Router Static Only exercise specialized browser delivery paths. Capture the graph from any fixture that produces a JS entry when claiming graph coverage for that fixture. |
| Static-only and style-only builds | First verify that no executable browser entry is delivered. A build can emit CSS only or omit client output entirely. An observer artifact that names a removed entry is insufficient to classify the result. |
| Library packages and server adapters | Library typechecking and server-only Nitro packaging do not produce a Router browser entry. When an application uses them, verify the application's entry graph. |

The observer/evaluator follows static, dynamic and implicit chunk edges. It
identifies Hono by package identity. Modules that were only parsed appear in
diagnostics. `MET` means the supplied graph is complete and passes the Hono
check. `VIOLATED` means a reachable chunk includes Hono. Missing, malformed or
incomplete evidence yields `UNPROVEN`. Browser behavior requires a separate test.

The generic executor check retired on 2026-12-08. Schema v2 reports module
diagnostics directly. V1 graphs yield `UNPROVEN` with
`unsupported-schema-version`. Rebuild the application to produce a v2 graph. The
retired standalone checker's `--json` report used
`openelement.browser-entry-graph-check/2`.

## Current verification

Base CI runs `lint`, `test`, `e2e` and `pack` on the candidate; full qualification
(`e2e-full`, `bfcache`, `fresh-install`) is a dispatch-only AutoFlow CI run with
`full_qualification=true` and the candidate's `expected_sha`. Locally:

```sh
pnpm exec vp run --no-cache check
pnpm exec vp run --no-cache test
pnpm exec vp run --no-cache test:e2e
```

Router suites and browser fixtures still read the observer artifact
(`tests/fixtures/router-static-only/e2e/browser-graph.ts`,
`tests/fixtures/router-request-time/e2e/kr2-testlib.ts`). Record the actual build
command, the clean candidate SHA, the artifact path, the observed result and the
scope of the consumer. The browser graph observer is report-only in the build;
the standalone checker verdict is retired, so the release decision relies on the
applicable current tests and the recorded observation.
[Historical applicability audit and measurements](https://github.com/open-element/openelement/blob/e655a0bab6f1396f4ed1a10208794e51e592b0ce/docs/architecture/p1-applicability-record.md)

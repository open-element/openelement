# Web Components interoperability qualification fixture

Canonical Web Components **contract** qualification (#1175): an owned,
synthetic probe corpus covering the four framework origins — native, Lit,
FAST, and Stencil (Ionic compiled output) — exercised against the
browser-native Custom Element contract.

## Contract

The human-readable interop contract lives at [web-components-interop.md](../../../docs/integrations/web-components-interop.md).

## Artifact consumption

This fixture consumes workspace **source** artifacts: `qualify.ts` generates a
fresh app with `packages/create` into a temp directory, aliases every
workspace package to its in-repo source, copies the fixture sources from
`./app` in, and builds with the in-repo Router build CLI. The probe
dependencies (Lit, FAST, Ionic) are consumed as pinned npm packages.

## Canonical corpus vs generated evidence

- `corpus.json` is the **canonical corpus** — the single hand-maintained
  source of truth (components, tags, probes, placements).
- `compiler-output.cem.json` is **generated evidence**: the qualifier
  regenerates the CEM manifest from `corpus.json` on every run
  (`generateCemManifest`) and validates it fail-closed. It is gitignored and
  written only into the temporary work directory.
- `interop-evidence.json` is **generated evidence**: the full qualification
  record, regenerated on every run into the temporary work directory and
  printed to stdout. It is gitignored and must never be committed as a second
  source of truth.

## What it pins

- CEM manifest validation (`validateCemManifest`, fail-closed on malformed
  input) and corpus/CEM tag parity. The regenerated manifest is typed by the
  upstream CEM schema package (`npm:custom-elements-manifest@2.1.0`), the
  generic metadata authority; runtime schema validation and analyzer-based
  generation stay deferred (ADR-0154 and
  `docs/architecture/compiler-and-element-runtime.md`);
- SSR form: foreign probe tags present with authored light-DOM children, no
  DSD template, and explicit `client-only` admission in the Router's build
  output. The OpenElement fixture island renders with DSD. The evidence
  document records the observed decisions under `ssr`;
- the browser-native CE contract in **chromium, firefox, and webkit**:
  property/attribute reflection, composed events, slot projection, css-part
  presence, shadow root, upgrade order (constructor before connected),
  pre-upgrade identity and live-state preservation, plus fresh-DOM probes.

## Native scoped registry control

Before loading the app, the qualifier parses two plain HTML shadow trees
using `application.scopedTag`. Each browser reports three separate observations
under `browsers[engine].scopedRegistry` in the generated evidence.

- `creation` checks that the browser can construct a registry.
- `construction` checks the constructor returned by explicit scoped
  `document.createElement` in two registries.
- `dsdInitialization` checks deferred upgrade against a competing global
  definition. One scope defines before initialization. The other defines
  later and calls `upgrade(root)` explicitly. Both retain the same child,
  input value, scoped style and composed event behavior after reconnection.

The [shared capability check](../../../tools/lib/scoped-dsd-probe.ts) pins
native support on Chromium and macOS WebKit. Without DSD support the
control keeps readable content and avoids competing global registration.
A false value records missing support even when fallback checks pass.
The [Router tests](../../../packages/router/__tests__/scoped-owners.browser.test.ts)
exercise application activation separately.

## Generated host slice (M09-3)

Besides the two canonical placements, the corpus is hosted a third time by a
**real generated Native Custom Element**: `app/components/interop-generated-host.tsx`
is a function-component island (`export const openElement = { hydrate: 'load',
ssr: false, root: 'shadow' }`) that the build's generated-element lane
compiles — the fixture never hand-writes generated Custom Element code. The
page authors the four canonical foreign probe tags as that host's **light
children**, so the host's authored `<slot>` / `part` / `onClick` surfaces
project and control the same four origins.

What the generated-host block asserts (same 7 probes as the canonical
placements, plus host-level facts):

- the host is a plain tag with authored light children in SSR, **no DSD
  template**, and the admission plan classifies it `client-only` with the
  `openElement.ssr is false` island reason — entry-level DSD SSR for generated
  islands has no production caller yet (M11 wiring), so this fixture records
  the boundary instead of faking SSR capability;
- the host is defined by its island client entry, upgrades in place, and
  mounts its authored shadow root; native slots project the named caption and
  the four foreign children; the authored `part` token is present; the authored
  `onClick` runs exactly once with no DOM event attribute; the composed click
  crosses the host's shadow boundary to the document;
- the four foreign probes still satisfy property/attribute, event, slot,
  css-part, root, upgrade-order, pre-upgrade identity and live-state; their own
  composed events reach the document through the host;
- the foreign probe tags are **not** registered before the fixture client runs
  (the fixture client stays the only definer — no auto-registration).

A separate `ssr: true` generated shadow host exercises DSD stylesheet
delivery and in-place browser claim. The `qualify` run records local,
per-engine evidence.

## Boundary with `fixtures/third-party-web-components/`

This fixture owns the **canonical contract** corpus (owned synthetic probes,
three browsers, CEM + SSR capability semantics).
`fixtures/third-party-web-components/` owns **real third-party library**
admission and smoke behavior (published npm packages — Shoelace, Material
Web, FAST, Ionic — chromium). Do not duplicate real-library admission checks
here or contract probes there.

## Run

```sh
vp run --no-cache --fail-if-no-match --filter @openelement/fixture-web-component-interop test
vp run --no-cache --fail-if-no-match --filter @openelement/fixture-web-component-interop qualify
```

Set `OPEN_ELEMENT_KEEP_INTEROP=1` to keep the generated temp app and the
regenerated CEM/evidence artifacts for inspection.

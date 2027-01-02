# Third-party Web Components qualification fixture

Qualifies that mature third-party Web Components can be consumed directly
inside an OpenElement app.

## Contract

The human-readable interop contract lives at [using-third-party-web-components.md](../../../docs/integrations/using-third-party-web-components.md).

## Artifact consumption

The application uses the same local npm archives as the packed Starter
check. The installed Create CLI scaffolds an application beside its own
installation. The application installs Router, Compiler, Element and
Protocol from those archives and pins Lit, Shoelace, Material Web, FAST,
Ionic and Stencil. Its own Router CLI builds the application. The harness
rejects dependencies resolving back into the repository.

The Stencil project under `stencil/` builds and typechecks separately.
It emits the host and its declarations for the consumer. The generated
application runs its own typecheck after the Router build so a missing
declaration or a build that removes the types fails the smoke test.

## What it pins

For each consumed component kind (Lit, Shoelace, Material Web, FAST,
Ionic/Stencil, bare-native, plus the OpenElement control island):

- SSR form: tag presence, authored literal attributes, light-DOM children,
  DSD `<template shadowrootmode>` presence/absence, no `data-eid` markers,
  and the clean `/client/assets/` island loader registry;
- the observed render path per tag: `ssr+client` for the OpenElement control
  island (DSD template plus client entry) and `client-only` for opaque foreign
  hosts;
- browser capability evidence: registration, upgrade, shadow root, slot
  projection, attribute/property reflection, composed events, interaction
  event propagation; hydration safety is `null` unless pre-upgrade identity
  was actually captured;
- metadata availability per library (CEM / Stencil collection manifest).

The run prints a JSON record to stdout. Each selected engine must pass the
capability checks. The advisory T0 result also requires evidence from every
selected engine. The single-engine fields retain the Chromium observations
when available, otherwise those from the first selected engine.

Eleven representatives probe rendered text without JavaScript, `:defined`
styling, actual slot assignment and pre-upgrade host and child identity.
Material uses named icon slots. The slotless `wc-lit-host` demonstrates
host identity and styling independently. It cannot establish child identity
or projection, so its hydration safety stays `null` and T0 stays unproved.
The paired `wc-lit-projection` uses the same Lit render method with an
additional named slot. Its authored label must remain visible without JS,
keep the original child and appear in the actual assigned nodes after upgrade.
The report retains both rows so the slotless control cannot earn T0.
CEM metadata alone cannot establish T1 or T2.

For Shoelace `sl-switch`, the [snapshot probe](./qualify-snapshot.ts)
also tests a necessary T1 condition. Start with the no-script host,
load the built registration module and capture the resulting shadow
markup. Replay it as declarative shadow DOM in a fresh document. Check
and focus the input before loading the module again. The report records
the snapshot digest, module path, number of controls, identity, focus,
input state and host state per engine. A duplicate input or a lost edit
denies this snapshot path even if T0 succeeds. A successful probe alone
cannot promote a component. It does not cover versioned cache invalidation,
style capture, streamed data separation or a T2 adapter.

The separate [adapter route](./adapter/route.ts) uses Lit SSR directly to
render a Material Web button at `/buy`. The local harness serves that route
through the clean static-file/request handler only during the probe.
The default route starts with a native POST form. The Material button
stays hidden until it has updated and belongs to the form. A focused native
button remains in place. The browser submits the quantity to a local echo
handler that validates the value and returns a receipt without placing an
order. The harness checks one accessible action and one POST per Enter.
The report lists the received bodies under `adapter.checkoutPosts` in order.

| Quantity | Submission path |
| ---: | --- |
| 5 | Native button focused before registration |
| 6 | JavaScript disabled |
| 7 | Client module request failed |
| 8 | Adapter missing on the server |
| 9 | Upgraded Material button |

The separate `?probe` mode exposes the server button directly to test DSD
identity. Registration waits for the browser to focus that button.
The [client](./adapter/material.ts) loads hydration support before the
component and releases deferred hydration. The response tail stays
pending until the original button accepts property updates and a keyboard
activation. Before EOF the same button disconnects and reconnects twice.
Detached clicks must leave the count unchanged. Each Enter after reattachment
must increment it once without replacing the shadow button or light children.
A no-script visit checks button visibility and a different quantity.

Read `adapter` in the report for the placement, package version, client
bytes, hashes, browser versions and fallback reasons. T2 requires the
full engine set. The static corpus retains its original T0 grading.
Missing capability, an unsupported version, failed preflight and a real
Shoelace render failure must yield just the opaque host and its label.
After the first byte, a failure must reject the reader. The fixture
checks demand and cancellation both before and during the tail read.
Request abort must reject a pending read. Reader cancellation must finish
it. Both must forward the original reason to the producer's signal even
when the producer is still waiting.
The adapter client is compiled in memory and excluded from the static
application's script inventory.

The interactive page checks eight event sources on initial connection
and again after each of two disconnects. The third-party hosts create their
OpenElement child islands in their own open shadow roots or light DOM; the
page's hidden island seeds register those children for the clean Beta 4
island loader. A click on the detached badge must leave the application log
unchanged. Reconnecting must restore the three appended light children by
identity and deliver one event per action. The `wc-unused-late` island is
never hosted, never enters the page registry, and its chunk is requested zero
times while the hosted island chunks are requested.

The report's `delivery` section compares all published scripts with
unique same-origin JS paths requested by this page in each engine. The
separate snapshot probe is excluded. Sizes use raw bytes and per-file
gzip level 9. These are file sizes, not measured HTTP transfer sizes.
A second in-memory Vite build uses the installed consumer's two
registration entries without loading its OE config. Only byte-identical
outputs count toward `identical`. That set includes fixture code and
dependencies. The remaining bytes include application code and runtime
support. The application budget still covers every published chunk.

Set `OPEN_ELEMENT_TIER_REPORT` to a writable path to emit the generated
JSON. The release workflow uploads it as an advisory artifact. Publishing
and hosted Workers qualification remain separate. Keep generated evidence
outside the repository.

## Boundary with `fixtures/web-component-interop/`

This fixture owns **real third-party library** admission and smoke behavior
(published npm packages, Chromium, Firefox and WebKit). `fixtures/web-component-interop/` owns
the **canonical Web Components contract** corpus (owned synthetic probe
components: native, Lit, FAST, Stencil) — CEM manifest validation, fail-closed
SSR capability classification, and the full browser-native Custom Element
contract (property/attribute/event/slot/css-part/root/upgrade-order,
pre-upgrade identity and live-state preservation) across chromium, firefox,
and webkit. Do not duplicate contract probes here or real-library admission
checks there.

## Run

```sh
# Build fresh archives and run the checks from the repository root.
pnpm --dir tests/fixtures/third-party-web-components run smoke

# Reuse archives from an existing pack run during qualification.
pnpm --dir tests/fixtures/third-party-web-components run smoke:packed
```

Set `OPEN_ELEMENT_KEEP_THIRD_PARTY_WC_SMOKE=1` to keep the generated temp app
for inspection.

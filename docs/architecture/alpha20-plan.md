---
status: active
topic: Alpha20 scope and Beta entry
summary: Scoped registries, native TSX, Hono v5 and Oros built on Doc Kit Core with package-local agent manuals and official site adoption.
---

# Alpha20 — native delivery, simpler tooling and the last Alpha

Decision of 2026-12-15. Alpha20 is the final Alpha and the last major design
pass before Beta1. No Alpha21 is planned. This is the single scope and
acceptance plan. It sets no publication date, changes no release ledger and
claims no completed implementation.

**Element and Router remain the two core products.** Oros is a documentation
product built on Doc Kit Core, with Element and Router for web delivery.
It produces standalone agent manuals for npm packages and sites for readers.
Existing Doc Kit projects can invoke Oros as a third-party generator. UI remains optional.
Oros is the chosen name for the site builder. “openElement documentation”
identifies the content at openelement.org. The four commitments below,
including adoption by the official website, must pass on the packed
candidate before publication. The three net reductions also block release.
Public registry and deployment checks follow publication and block Beta1.
Package names and command spellings are proposed until verified in a clean
install. No new API is implied to exist in Alpha19.

**One developer journey.** A project already has documentation in two
languages. Its author installs a code block enhancement without adopting the
OE application stack, uses it on an existing page and in React, then publishes
a small independent documentation site with Router, including an enhanced
Element, a dynamic route and a form that works on a full page load. Readers can still read and select
code without JavaScript. A developer or agent can discover the supported
import, correct a mistake and verify the result from published artifacts.

Start with [P1–P8 and the five questions](./design-principles.md) and the
[developer guide](../../DEVELOPER.md). The same examples, package bytes and
acceptance criteria serve human and automated consumers.

## Reading paths

- [Scope and execution order](#release-scope-and-sequence) and [design review](#design-review-across-the-release)
- [Element and scoped registries](#a20-01--element-as-an-independent-product) and [delivery costs](#a20-02--pay-for-each-capability-only-where-needed)
- [Router, TSX and Hono](#a20-03--router-as-an-independent-product)
- [Net reduction and evidence](#a20-04--remove-maintenance-work)
- [Oros](#a20-05--oros-built-on-doc-kit-core), [installed manuals](#agent-first--the-manual-ships-with-the-documented-package) and [website migration](#official-website-adoption--required-before-alpha20)
- [Integration](#integration-and-conflict-map) and [Beta entry](#exit-to-beta1)
- [Final objective and decision rule](#final-objective-and-decision-rule)

## Release scope and sequence

The [Alpha19 release](https://github.com/open-element/openelement/releases/tag/alpha.19)
targets `0b66c6841`. The product split predates this plan. Start with the
[product model](./product-model.md), [distribution contract](./packages-and-distribution.md)
and [Router architecture](./router-and-server-runtime.md). The comparison
below uses the release tree and selected GitHub main files at `7f7f53384`.
Existence of a test establishes prior coverage, never a new candidate pass.

| Work | Keep as an Alpha19 control | Alpha20 delta |
| --- | --- | --- |
| 01 Element | [Standalone Vite](../../examples/standalone-vite/README.md) and [packed plain HTML](../../tools/release/consumer-packaged-element.ts) already exercise registration without Router. | Ship scoped custom element registries and a prebuilt library without author tooling. Prove the documented registration path in plain HTML and React and align public types and CEM. |
| 01 UI | [Real library admission](../../tests/fixtures/third-party-web-components/README.md) and the [interop corpus](../../tests/fixtures/web-component-interop/README.md) already exercise third-party elements with workspace OE. | Measure the remaining cost in a packed OE consumer. Keep a direct-use recipe where wrapping adds no value. |
| 02 Delivery | [Capability tests](../../tests/fixtures/router-native-framework/e2e/client-capabilities.spec.ts) cover script-free pages and selective loading. Alpha19 shipped list, HMR and response encoding improvements. | Isolate instance count from package count. Only claim savings for measured duplicate work removed. |
| 03 Router | [Route Mode isolation](../../tools/release/consumer-packaged-router.ts), shared matching, form parity, cancellation and focus tests already exist. | Require Hono >=5.0.0 when used, fix direct HEAD 405 disposal and verify navigation races. |
| 03 TSX | [Author contract](./tsx-author-candidate-contract.md) and [case catalogue](./tsx-author-candidate-contract-cases.md) cover syntax and diagnostics. Nested lists and prop spreads shipped. | Admit new ordinary TSX forms with JavaScript evaluation semantics. |
| 04 Maintenance | [Shim inventory](./shim-inventory.md), size rules and seam ownership already exist. | Reduce existing-product code and overall maintenance and complexity. Reconcile example pins with public instructions. |
| 05 Docs | The site has bilingual navigation, API extraction, [Pagefind](../../www/build-pagefind.ts) and [llms.txt](../../www/public/llms.txt). | Ship Oros on Doc Kit Core with an HTML target and an offline npm manual target. Prove both external entry paths and migrate the official website to the same public package. |

### Execution order on main

Use one consolidation PR. Start 04 with the baseline and settle it on the
combined diff. Keep 01 and 03 independently reviewable. The conflict map
below applies before edits to shared code.

| Required Alpha20 outcome | First implementation step | Release proof |
| --- | --- | --- |
| P0 · 01 Scoped registries | Separate constructor lookup from global registration. | Two libraries use one tag with different constructors in the same document, including Router SSR and client updates. |
| P0 · 03 Native TSX | Freeze red Alpha19 examples and ordinary TS controls before lowering changes. | Previously rejected real examples build unchanged and preserve order, identity and effects across rendering modes. |
| P0 · 03 Hono v5 | Fix direct HEAD 405 disposal and run the packed adapter on v5. | No-peer isolation, v5 floor and open-range app integration pass, including type checks and production requests. |
| P0 · 05 Oros | Start with one external Doc Kit target producing one real page. Grow that target into the site product. | Three sites share the same package. An offline consumer completes a task using the installed library manual alone. |
| 02 + 04 Cost and simplification | Measure the same library and site before and after. | Show less existing-product code, fewer maintenance obligations and simpler change paths with equivalent coverage and public example parity. |

Start the Oros consumer and router adapter checks immediately against Alpha19.
Use a docs component gallery requiring same-tag isolation and ordinary TSX as
the integration case for 01 and 03. Keep the standalone tests independent.
Finish with the same packed artifacts, measurements and migration guide.
A blocked required outcome holds Alpha20. External UI library selection
and upstream acceptance remain independent. Official site adoption is required.

**Scope rule.** The sections below specify acceptance scenarios. For each,
cite the existing check first and add only missing assertions to its owner.
A passing control creates no implementation task. Keep a failed technology
trial out of production and preserve the required consumer outcome. Defer
additional scope unless a reproducible release blocker changes the decision.

### Implementation checkpoints

Use the existing consolidation PR to record the following decisions. These
checkpoints order dependencies within the five work items. Independent probes
can run together after recording the baseline and reviewing the conflict map.

| Checkpoint | Work that can proceed | Decision before expanding |
| --- | --- | --- |
| 1. Reproduce | Run the unchanged Alpha19 journeys, inspect the current main tree, capture site output and measure maintenance costs. | Separate existing behavior, confirmed defects and genuinely missing features. Keep a reproducer for each proposed behavior change. |
| 2. Prove the difficult boundaries | Test native registry isolation without Router, TSX semantics without the gallery, direct HTTP behavior before Hono wrapping and one Core-derived library manual without the website. | Identify any unsupported platform or metadata loss. Record the smallest change and the old responsibility it can retire. |
| 3. Integrate one example | Use the same packed library for the gallery, starter, Doc Kit target and one translated official guide. Exercise a full load and enhanced navigation. | Confirm the installed manual, reference page and live component agree. Recalculate projected net cost before migrating the remaining pages. |
| 4. Replace existing paths | Complete the supported browser and host matrix, all manuals and the full website. Remove superseded writers as each group reaches parity. | A clean production build and an incremental edit must agree. Verify deletions against the actual combined tree. |
| 5. Qualify | Freeze one candidate and record the five work-item results, including delivery cost and all three reductions. | Apply the publication and Beta rules below. A changed artifact invalidates its previous evidence and downstream results. |

When a checkpoint fails, continue work independent of the failure. For
example, a missing Core field blocks migration of the affected content class.
Keep its existing writer until the public Core path preserves the data.
Continue the Element and HTTP checks. A trial of a third-party control can
end with a native recipe. It cannot displace a required product outcome.

## Design review across the release

Use the [design constitution](./design-principles.md) in order of impact on
readers, authors, maintainers and implementation elegance. Record deviations
and the competing principle in the change or ADR. Reuse the cited test owners.
A plan entry is a proposed check, never a recorded pass.

| Design question | Decision and evidence at the consuming boundary |
| --- | --- |
| Runtime Agnostic · P3, P8 | Compare Router responses on Node, Workers and the Nitro mount. Keep Hono context inside the adapter. Install Element alone. Build Oros with Doc Kit on the declared build host, then serve the result without that toolchain. |
| Web Standards First · P1, P5, P7 | Use native registries, DSD, links, forms and direct third-party tags. Compare scoped and global paths. Never patch the browser registry or introduce a TSX dialect to simplify code generation. |
| HTML First · P2, P4 | Inspect original HTTP bytes for title, canonical URL, language, prose, code, navigation, form controls and fallback content. Run the same assertions on the starter, Doc Kit target and official website. |
| Progressive Enhancement · P4 | Disable, delay and fail scripts under CSP. Reading, linking, selecting code and native form submission survive. A missing search index leaves working navigation. Check focus, stale responses and event counts after recovery. |
| Agent First · P6, P8 | A clean consumer discovers the correct package, fixes a located TSX error and follows a symbol to the correct localized anchor using only public outputs. Rename or delete the symbol and reject stale HTML, search and machine links. |

### P1–P8 decision record

| Principle | Consequence for Alpha20 |
| --- | --- |
| P1 Platform | Registry identity belongs to the platform. Compiler and Router pass it through. Keep the existing interop corpus, and avoid a new registry or metadata scanner. |
| P2 Compile time | Lower TSX and render Markdown at build time where static. Attribute all reachable JS, CSS, HTML and DOM growth including shared helpers. A static article must not ship the Markdown parser, highlighter or JSX interpreter. |
| P3 WinterTC | Plain Fetch is the host-neutral contract. Resolve v5 bindings at the edge. Static output must not require a server process. |
| P4 HTTP and enhancement | Test HEAD body disposal, cache headers, 303, 422, 404, form fallback and preservation of native state. Fail a build on unsafe embeds, missing accepted content or ambiguous slugs. |
| P5 Deletion | Identify the previous writer and removal condition before each migration. Remove the superseded path after parity. Keep no permanent fallback renderer, global registry shim or private website fork. |
| P6 One source | Feed one ordered page model from authored content, Doc Kit entries and public declarations. Derive navigation, anchors, sitemap, API pages and machine references from that model. Index rendered pages once. |
| P7 Precedent review | For each changed contract record native alternative, build-time option, unavoidable runtime cost and intentional difference from Lit, Hono, SvelteKit or Starlight. Back the difference with an existing or new consumer check. |
| P8 One owner | Register new seams and their downstream tests with implementation. Element owns registration, Compiler owns lowering, Router owns requests and transitions, Oros owns the site model and rendering policy, and www owns its content and identity. |

Keep machine output parseable. Send actionable failures with paths, source
locations where available and recovery steps. An unsupported host or skipped
page must never appear as successful coverage.

## Baseline and evidence

Start from current upstream main. Compare a clean
checkout at the Alpha19 release revision with the six published
`1.0.0-alpha.19` packages. Distinguish published behavior, subsequent main
changes and local experiments. Never reuse measurements from an older branch
as release results.

Follow [evidence provenance](./security-and-release-engineering.md#evidence-provenance). For each work item,
record source SHA, clean status, tarball integrity, tool and browser versions,
exact command, fixture, baseline, candidate, delta, result and remaining
limits. Use the existing release evidence mechanism. Track pass, fail, blocked
and untested separately. No separate dashboard or hand-copied generated data.

### What developers actually install

At the reviewed main revision, both `examples/standalone-vite/package.json`
and `examples/order-editor/package.json` pin Alpha18. The standalone release
leg substitutes candidate tarballs. The [examples index](../../examples/README.md)
identifies Order Editor and Quote as manual. Run the unchanged copy path
and the candidate path separately. Align pins and README instructions with
a published version or label intentional compatibility pins. Verify the
unchanged copy again after publication. Never publish instructions pointing
to an unreleased dependency.

### UI consumer gap

On 2026-12-15 an isolated npm install of `@openelement/ui@1.0.0-alpha.19`
with TypeScript 6.0.3 (Node 26.15.0, npm 11.16.0) exposed an ambiguity.
All six component subpaths re-export a generated constructor in JavaScript.
Importing those names under strict TypeScript failed on all six. The package
README describes the code block and theme toggle classes as unexported.
This establishes a gap for the proposed consumer path. It does not establish
that generated names are supported public API.

Reproduce in an empty directory using the published package. Write
`consumer.ts` with the import and registration below, repeating for the CEM
declarations on the six component subpaths. This is a diagnostic probe only.

```ts
import { OpenCodeBlockElement } from '@openelement/ui/open-code-block';
customElements.define('open-code-block', OpenCodeBlockElement);
```

```sh
npm install --ignore-scripts @openelement/ui@1.0.0-alpha.19 typescript@6.0.3
./node_modules/.bin/tsc --noEmit --module esnext --moduleResolution bundler --target es2022 --strict consumer.ts
```

Expect TS2614 for button, theme toggle, code block, dialog and dropdown,
and TS2724 for input on that baseline. Verify the candidate separately with
the **chosen public path**. The old probe may still fail for internal names.
The code block also declares a property-only `copyLabel` while the CEM has
no member entry for it. Check that discrepancy separately from registration.

## A20-01 · Element as an independent product

Reuse the gated counter and packed shadow leg for the author side. Add
a downstream install of already compiled output without UI or Router. Verify typed
properties before upgrade, attributes, slots, composed events across the
shadow boundary, form behavior where applicable, disconnect and reconnect.
Repeat inside Router across SSR, claim and navigation. Check the same node
and one handler after claim, cleanup after removal and isolation between
instances. This control must keep working if the UI library is removed.

Compare [Stencil v5 exports (5.0.0-rc.23)](https://github.com/stenciljs/core/blob/v5/packages/core/package.json).
Its standalone and ordinary client entries point to the same JS file, while
lazy loading selects another. Trace resolved files and actual evaluation
counts before proposing a new OE entry or package. Use
[Lit’s upgrade regression](https://github.com/lit/lit/blob/main/packages/reactive-element/src/test/reactive-element_test.ts#L3055) and
[property restoration](https://github.com/lit/lit/blob/main/packages/reactive-element/src/reactive-element.ts#L1475) as controls. Assign an object
before definition, then upgrade, await the first update and change it again.
Reuse [existing property tests](../../packages/compiler/__tests__/semantic-ir/generated-element.nonprimitive-properties.browser.test.ts)
for pre-definition writes, reference updates, reconnect and claim mismatch.
Keep SSR adoption distinct from fresh mount. A matching claim can retain
server text until an update even when the live property has changed.
Only extend coverage if the packed consumer differs.

### Scoped custom element registries · required

Follow the [HTML registry contract](https://html.spec.whatwg.org/multipage/custom-elements.html#custom-element-registries)
and [declarative shadow root options](https://html.spec.whatwg.org/multipage/scripting.html#the-template-element).
Keep the default global path. Support an explicit native registry for a
component tree and an import that leaves the global registry untouched.
Prove the API in plain HTML before adding Router configuration.

- Render two shadow roots with distinct registries defining the same local
  name, plus a global control. Assert constructor, event, style, state and
  nested child identity on first mount, late definition, updates and reconnect.
  Reject a conflicting redefinition within one scope with a useful diagnostic.
- Audit `generated-element/shell.ts`, DOM creation in the generated runtime,
  `entry-client-codegen.ts` and Router SSR lookup. Bind creation and definition
  to the correct registry. A tag-only process cache cannot distinguish scopes.
  Keep server resolution request-local by scope and component identity. Never
  serialize a registry object or share a request's live registry across users.
- For DSD defer global upgrade with `shadowrootcustomelementregistry` where
  supported. Initialize the scoped tree before claim. Exercise late scripts,
  Router swaps, two parallel SSR requests, HMR and upgrade failure. Verify
  preserved node identity and inputs. SSR and disabled JS retain readable HTML.
- Probe creation, scoped construction and DSD initialization separately in
  Chromium, Firefox and WebKit. Publish the capability matrix and test the
  missing-feature path. Preserve fallback content and diagnose unavailable
  isolation. Never silently register conflicting definitions globally. A
  fallback alone cannot satisfy native scoped support. Update the existing
  interop contract and its corpus alongside the public API.

### Existing UI as a compatibility fixture

1. Trace source configuration, generated names, packing, declarations and
   CEM for all six UI entries. Inspect `tools/lib/packed-generated-elements.ts`,
   `packages/ui/tools/generate-cem.ts` and the installed tarball together.
   Reuse `tools/release/consumer-packaged-ui.ts` for declaration coverage.
   Keep the existing Router application test as a distinct control.
2. Prefer an existing supported registration path if it works. Otherwise
   document the smallest contract in an ADR before changing public exports.
   Preserve the authored default and Router discovery. Keep internal SSR
   helpers private. Do not promote the whole experimental UI package.
3. For every advertised entry, compile the documented example without casts,
   declaration shims or workspace aliases. Run the same import in a browser.
   Check CEM names, properties, attributes, events, slots and CSS parts against
   behavior. If public, expose `copyLabel` as a property, never as an invented
   attribute. If private, exclude it from usage examples and document why.
4. Ship a plain HTML/ESM page and a React/Vite production build using packed
   components without OE Router, compiler plugins or repository source. List
   actual peers, CSS, registration and any import map. Verify code remains
   selectable before upgrade, with delayed, failed or disabled scripts, and on
   reconnect. Exercise copy success, denied access, keyboard feedback, unchanged
   light DOM and cleanup. Add a second component and repeat registration.

Test both one library and two independent libraries sharing a compatible peer.
Include nested children, unused siblings and a conflicting tag. Verify one
registration per required definition, no silent replacement and no unused
component in the bundle. Document incompatible peer behavior. Compare
[Stencil's standalone choices](https://stenciljs.com/docs/v5/standalone)
and [GitHub's HTML fallback](https://github.com/github/relative-time-element).
No new self-contained HTML file format or framework-specific wrapper suite.

### Reuse policy for UI

Freeze catalogue expansion. Retain supported tags and contracts. Prefer
native controls, then direct third-party tags with recipes, then a thin
adapter only for a demonstrated integration gap. Avoid mirrored APIs,
forked upstream source, global auto-registration and new core dependencies.

| Need | First trial | Local responsibility |
| --- | --- | --- |
| Button, input, dialog, dropdown | Keep native controls, dialog and popover where sufficient | Preserve forms, focus return, keyboard and SSR behavior. |
| Time and date enhancement | [GitHub relative-time](https://github.com/github/relative-time-element) | Pass readable time as children. Test delayed upgrade and navigation with no wrapper. |
| Larger catalogue | [Web Awesome](https://github.com/shoelace-style/webawesome) Copy Button imported individually | Verify base styles, theme mapping, assets, registration and runtime cost before expanding. |
| Positioning gap | [Floating UI DOM](https://floating-ui.com/docs/getting-started) only if native anchors fail a real case | Own setup and disposal alone. |
| Code block and theme toggle | Keep as small reference integrations | Retain readable content and existing theme behavior. |

Follow the [existing integration contract](../integrations/using-third-party-web-components.md).
Reuse the existing consumer for two optional comparisons. Compare direct
use against a recipe and add a wrapper only if needed. Test keyboard, focus,
accessible names, form submission where relevant, no-script fallback, DSD
and delayed upgrade, repeated Router visits, CSP, base paths and tag conflicts.
Record license and attribution, upgrade effort, added JS/CSS including shared
runtimes, asset requests and deleted local code. Keep optional imports at
the consumer edge. Reject a migration that duplicates upstream state or
weakens semantics. A rejected trial still documents a supported integration
or a precise limitation. No bulk port before these results.

### Upstream implementation checks for the UI trial

- [Relative Time exports](https://github.com/github/relative-time-element/blob/main/package.json) distinguish the defining root from
  the class-only subpath. Compare [automatic registration](https://github.com/github/relative-time-element/blob/main/src/relative-time-element-define.ts#L3)
  and [disconnect cleanup](https://github.com/github/relative-time-element/blob/main/src/relative-time-element.ts#L798). Load the class-only entry first
  in a fresh document, assert no definition, then load the defining entry.
  Revisit the page and verify one active updater. Exercise conflicting
  definitions in isolation. A successful import alone cannot prove identity.
- Trial [Web Awesome Copy Button](https://github.com/shoelace-style/webawesome/blob/next/packages/webawesome/src/components/copy-button/copy-button.ts#L14) beside the same static
  code sample. It imports Icon and Tooltip. Compare the whole dependency
  graph with the existing copy enhancement, including denied clipboard access.
  Keep the native dialog. [Web Awesome Dialog](https://github.com/shoelace-style/webawesome/blob/next/packages/webawesome/src/components/dialog/dialog.ts#L105) also calls
  showModal and adds Lit, scroll handling and dismissal coordination.
  Borrow its [autofocus and Escape cases](https://github.com/shoelace-style/webawesome/blob/next/packages/webawesome/src/components/dialog/dialog.test.ts#L23). These next-branch
  observations need confirmation on a pinned free release before adoption.
- [Zag menu connect](https://github.com/chakra-ui/zag/blob/main/packages/machines/menu/src/menu.connect.ts#L36) expects a service and prop normalization.
  Do not introduce a framework binding for today's native popover. For a
  demonstrated placement issue, exercise [Floating UI cleanup](https://github.com/floating-ui/floating-ui/blob/master/packages/dom/src/autoUpdate.ts#L289)
  on close and disconnect and count callbacks after repeated Router visits.

## A20-02 · Pay for each capability only where needed

Extend [#1548](https://github.com/open-element/openelement/issues/1548)
using the same packed consumers. Keep one synthetic control and real UI cases.

| Vary independently | Observe | Reject |
| --- | --- | --- |
| 1/10/100 instances of one static or live component | Raw and gzip HTML, nodes, markers, properties and state | Client JS or claim markers in the pure static control, shared mutable state |
| 1/5/10 components in one package and across packages | Raw and gzip JS/CSS, resolved runtime copies, chunk graph, stylesheet order | Redundant compatible runtime copies in a unified graph or missing styles |
| Unified build versus isolated bundles and mixed peers | Sum separately compressed assets, import identities and execution cost | Comparing different features or assuming isolated bundles deduplicate |
| SSR, mount and claim | Startup, SSR throughput and memory, retained node identity, cleanup | Wrong output, lost focus/input, double handlers or broken recovery |

First locate repeated bytes by module and execution phase. Check whether
browser output retains server-only code. Prefer dead-code removal and shared
stateless helpers when measurement supports them. Preserve slots, scoped
styles, custom element identity and lifecycle. Never share a mutable claim
cursor across instances. Keep necessary live markers and report their cost.
Use identical browsers, workloads and compression settings. Record repeat
counts and spread. Investigate regressions against existing budgets before
accepting a change. Do not reinstate a generic template interpreter.

Compare [WebC](https://www.11ty.dev/docs/languages/webc/) for host and page
asset decisions and [DOM Expressions](https://github.com/ryansolid/dom-expressions/tree/main/packages/babel-plugin-jsx-dom-expressions)
for separate DOM, SSR and hydration choices. Reuse the current producer.

## A20-03 · Router as an independent product

### Published HTTP finding and urgency

On Node 26.15.0 with only the published Alpha19 Router and TypeScript installed,
run the following as ESM. The matched POST-only route returns 405 with
`Allow: POST` and an observable body. A custom 405 stream also remains
uncancelled. A HEAD request resolved through GET disposes its stream.
The direct middleware exits early in both 405 branches of
`packages/router/src/internal/router/http-middleware.ts`. The generated
WinterCG boundary has a separate final HEAD check in `wintercg.ts`.
This probe establishes a direct Fetch discrepancy only.

```js
import { createRouteMiddleware } from '@openelement/router/http';
const route = createRouteMiddleware([
  { path: '/submit', handlers: { POST: () => new Response('ok') } },
]);
const response = await route(new Request('https://example.org/submit', { method: 'HEAD' }),
  async () => new Response('host', { status: 404 }));
console.log(response.status, response.headers.get('Allow'), response.body === null);
```

Prioritize a focused regression test now. Route both matched 405 answers
through the existing HEAD disposal helper. Preserve status, Allow and custom
headers. Check sync and async responders, cancellation exactly once, pending
and rejected cancellation, non-HEAD bodies and host-owned misses. Verify
the generated entry and adapter separately. Escalate to an expedited fix if
a supported deployment shows wrong wire output, sustained resource loss or
a blocked core journey. Do not accelerate unrelated Alpha20 work.

### Router acceptance matrix

| Boundary | Required consumer proof |
| --- | --- |
| Pure matching and HTTP without UI or Hono | Static versus parameter precedence, base and trailing slash policy, encoded params, repeated query, method resolution, 404 fallthrough and 405 Allow. Compare existing matcher controls before changing indexes. |
| Delivery | Exercise one page, detail URL, redirect, missing page and POST through dev and production SSR. Compare prerendered routes in SSG and production preview under a non-root base. Check status, headers, canonical URLs, asset paths and form results where supported. |
| Navigation | Compare direct links and reload with enhanced visits, back/forward, fragment and hash modes, focus, scroll, title, cancelled requests and rapid A to B to C. Never commit a stale page. Leave external links and downloads browser-owned. |
| Element integration | Verify claim, cleanup, styles, event counts, form state and third-party tags after repeated visits. With scripts disabled verify normal document navigation on server-addressable routes. |
| Development recovery | Add, rename, break, repair and delete a route. Check HMR, manifest, error location and clean-build parity. Measure refresh and navigation cost on the same fixture. |

Borrow [Astro's navigation lifecycle](https://docs.astro.build/en/guides/view-transitions/)
as a comparison for document replacement and script execution. Preserve the
existing Navigation API floor. Avoid adding a second history driver.
Use [Hono's test model](https://hono.dev/docs/guides/testing) for portable
request controls. Reuse existing suites before adding cases.

### Router source review and regression order

1. [Hono v5 dispatch](https://github.com/honojs/hono/blob/v5.0.0/src/hono-base.ts#L347) routes HEAD through GET and wraps
   the result. Its [HEAD test](https://github.com/honojs/hono/blob/main/src/hono.test.ts#L2755) checks the original method.
   Retain OE explicit HEAD precedence and stream cancellation. Test direct
   middleware before host wrapping so final disposal cannot hide a defect.
2. [SvelteKit form enhancement](https://github.com/sveltejs/kit/blob/main/packages/kit/src/runtime/app/forms/client.js#L114) checks the submitter before
   interception. OE already resolves overrides in `form-enhance.ts`.
   Run the existing browser comparisons in
   [effective-tuple](../../tests/fixtures/router-native-framework/e2e/effective-tuple.spec.ts)
   and [enhance-guards](../../tests/fixtures/router-native-framework/e2e/enhance-guards.spec.ts).
   Only add a missing combined case, such as two named actions plus
   [cancel a dialog](https://github.com/sveltejs/kit/blob/main/packages/kit/test/apps/basics/src/routes/actions/enhance/%2Bpage.svelte#L59). Compare method, destination,
   encoding, submitted entries and zero requests for cancel, with JS on/off.
3. [Astro transition ownership](https://github.com/withastro/astro/blob/main/packages/astro/src/transitions/router.ts#L388) and its
   [persisted form fixture](https://github.com/withastro/astro/blob/main/packages/astro/e2e/fixtures/view-transitions/src/pages/persist-2.astro) suggest testing focus and checked
   state together. Preserve [existing morph coverage](../../tests/fixtures/router-native-framework/e2e/dx02-morph-preserve.spec.ts)
   for node identity, typed values and focus. Reuse OE navigation tickets.
   Hold B's response, complete C, then release B. Assert C owns title, URL,
   content, focus and scroll, with no late script execution from B.
4. Adapt [React Router interruption tests](https://github.com/remix-run/react-router/blob/main/packages/react-router/__tests__/router/interruptions-test.ts#L97) to OE actions.
   [Disposed forms](../../tests/fixtures/router-native-framework/e2e/continuation-regression.spec.ts)
   already cover late HTML and network failures. Check remaining redirect
   and refresh combinations against the existing navigation tests. Use deferred
   responses instead of sleeps. Verify one server mutation at most per submit,
   no stale validation feedback on the destination and fresh data on return.
   Aborting a request cannot establish that a server mutation was rolled back.
5. [TanStack search validation](https://github.com/TanStack/router/blob/main/packages/router-core/src/router.ts#L1609) separates inherited inputs
   from route validation. Exercise repeated keys and unknown parameters across
   links, refresh and history. Keep URLSearchParams semantics. Defer a typed
   schema layer until an application demonstrates a concrete need.

### Native TSX expansion · required

Use TypeScript's normal parser and checker, standard editor tooling and
ordinary JS execution as the reference. No new directives, special wrapper
calls or ambient shims to unlock syntax. Keep explicit reactivity and safe
sink rules. Preserve the same source in standalone Element and Router.

1. Expand beyond the [current grammar](../../www/content/docs/guide/compiled-grammar.md)
   in three initial families. Cover nested typed parameter destructuring
   with aliases, rest and default expressions, statically resolvable intrinsic
   spreads through local aliases and conditional objects with later overrides,
   and ordinary local helpers with early returns in list and branch bodies.
   Reduce realistic examples from the Oros gallery and starter to tests.
2. Record the Alpha19 verdict for each case. Replace an already green example
   with a real unsupported variant in that family. Publish the before/after
   syntax matrix with runnable examples. Fixes alone cannot close this work.
3. Check getter calls, default evaluation only on undefined, spread order,
   single evaluation, lexical capture, sparse lists, nulls and mutation.
   Compare SSR, fresh mount, claim, subsequent update and disposal. Preserve
   source positions and reject genuinely ambiguous or unsafe operations with
   a localized diagnostic. No fallback JSX interpreter.

### Hono v5 compatibility · required

The adapter remains optional for users. Supporting v5 is mandatory for OE.
Test the published v5 line against the [v5 release](https://github.com/honojs/hono/releases/tag/v5.0.0)
and migration guidance. Use `>=5.0.0` for every direct Hono dependency. Inspect adapter return types,
`app.fetch`, handler bindings, optional peer diagnostics, generated package
metadata, Vite dev tooling and deployment examples independently.

- In clean installs test no Hono, 5.0.0 and the version selected by `>=5.0.0`. Without Hono, plain
  Route Mode and the generated Fetch entry work. Only explicit adapter use
  may require the peer. Typecheck a real adapter consumer without casts.
- Compare direct Fetch, mounted Hono and deployed entry behavior under a
  base path for GET, explicit and implicit HEAD, 405, query, POST form,
  redirect, cookies, errors, streaming, abort and host context. Run on Node
  and an independent supported host. Verify production and dev separately.
- Update peer ranges, hard-coded v4 installation hints, lockfile, public
  types and tests together. A v5 failure requires a fix before release.
  Keep Hono, Node tooling, Doc Kit and compiler code out of browser and
  portable data paths.

## A20-04 · Remove maintenance work

Inventory the six Alpha19 packages, site and tools before edits. Include Oros in the combined cost report. List oversized files
against the [file size policy](./file-size-policy.md), shims with retirement
conditions, duplicate fact writers and obsolete adapters. Check public exports,
dynamic loading, templates and generated consumers before declaring code dead.

For each deletion name the old responsibility, its remaining owner, removed
paths and consumer proof. Prefer deletion, then the platform, existing tools
and finally a small owned implementation. Compare dependency snapshots and
configuration steps as well as lines. Do not transfer hidden costs into
generated code, new dependencies or a second pipeline.

### Three independent release conditions

Measure code reduction for the existing engineering scope against Alpha19.
Report the new Oros product and the combined repository separately. The
maintenance and complexity assessments still include the entire release.
An individual feature can add code. Show the cost as soon as it lands and
identify what the combined product can retire. Scope cuts to required
features or test coverage cannot satisfy a reduction. If a condition remains
unmet, record it as a release gap.

| Cost | Measure on both revisions | Required evidence |
| --- | --- | --- |
| Total code | Physical lines across the repository including tests, examples, tooling, templates and site code. Break out production, tests and other code. | Excluding the new Oros product, lines decrease against Alpha19. Report the main delta separately. Also show file counts, bytes, handwritten production delta and generated output. Explain divergence. |
| Maintenance | Inventory distinct things maintainers must keep correct, including shims, independent writers, release procedures, compatibility branches and duplicated fixtures. | List additions and removals with owners and consumers. Retire more independent obligations than are introduced, including Oros release support. |
| Complexity | Trace the same tasks end to end. Count distinct manual edits, independent sources of truth and implementation paths a maintainer must understand. | Demonstrate simpler paths for existing tasks, including changes crossing packages. Address any new complexity elsewhere. A shorter file alone proves nothing. |

### Reproducible code baseline

Count Git blobs from clean committed trees with `git ls-tree -r --name-only`
and `git cat-file --batch`. Apply the same scope on both sides. Count all
paths matching `\.(?:[cm]?[jt]s|[jt]sx|css|html|tmpl)$` except the two
generated prefixes listed in the [file-size policy](./file-size-policy.md).
The existing-product comparison excludes only the new `oros/` workspace.
Keep website, tooling, tests and integration work elsewhere in scope. Report
the gross inventory, Oros subtotal and adjusted delta for each revision.
The gross total is informational. Do not credit relocated work as a saving.
Count newlines plus one for a nonempty final unterminated line. Test paths
follow the existing test naming and directory rules. The remaining files
include site, tooling, templates and examples, so their count alone cannot
be used as a production code metric.

| Revision | Code files | Test lines | Other counted lines | Total lines | Bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Alpha19 release `0b66c6841` | 2,039 | 239,025 | 183,563 | 422,588 | 17,126,651 |
| Pre-Alpha20 main `7f7f53384` | 2,039 | 239,087 | 183,393 | 422,480 | 17,122,181 |

The 108-line decrease between those revisions predates Alpha20. Attribute
only the candidate delta from the second row to this work. Recompute both
baselines if a new language or generated path changes the classification.
Report config, dependencies, documentation, generated manuals and build
artifacts separately. Include any executable code moved into data or
generators in the review. Do not count deleted prose, moved files, flattened
formatting, weaker tests or offloading work to consumers as simplification.

### Test the reduction estimate early

At `7f7f53384` seven plausible website migration inputs total 1,886 lines.
This is the size of the code under review. None is credited as savings yet.

| Current files under www | Lines | What must survive the migration |
| --- | ---: | --- |
| `tools/generate-site-content-data.ts`, `tools/generate-site-article-routes.ts`, `tools/generate-site-nav.ts` | 986 | Localized content, route identity, ordering and public links |
| `tools/generate-api-reference.ts`, `tools/api-reference-render.ts`, `tools/api-reference-surface.ts` | 653 | Public declarations, overloads, errors and reference links |
| `build-pagefind.ts` | 247 | One searchable production output with correct locale and fragment behavior |

After the first integrated example, estimate additions for the remaining
features, tests, Oros packaging and website integration. Compare against
identified deletions with working replacements. Count a move from www to
Oros on both sides. Even removing every line in this sample would offset
at most 1,886 new lines. More code may be eligible elsewhere only after
reviewing its consumers. Keep confidence and remaining unknowns visible.

If additions exceed credible removals, first drop optional wrappers,
duplicate generators and parallel configuration paths. Reuse existing
fixtures for missing assertions. Reassess the implementation before
expanding the website migration. If the shortfall persists, report the
projected gap and keep the release open. Do not promise a percentage
reduction before measuring the integrated result.

### Walk the same changes before and after

1. Rename a translated article and remove one heading. Track edits required
   to keep navigation, routes, anchors, search, sitemap and agent links in
   sync. Use the same input on the official site before and after migration.
2. Change a component property. Follow the declaration, emitted class, CEM,
   API reference, installed manual and browser behavior. Count every place
   a developer must repeat the fact. Test a stale record as a negative case.
3. Fix one HTTP response behavior. Compare direct middleware, the generated
   entry and Hono. Keep one semantic implementation with adapter tests for
   actual differences. Check the unwrapped response before any host cleanup.
4. Release an Oros patch and perform a framework bump independently. Count
   release decisions and manual stamps. Reuse packing and verification logic.
   Include the new independent version lifecycle in the cost calculation.

For each task record the input change, files edited by hand, facts maintained
independently, implementation paths touched and observed outcome. Count one
obligation per independently maintained behavior, regardless of file count.
Pair each retired obligation with the check that preserves its outcome.
For a new task such as publishing Oros, record the entire added cost. Never
invent a prior workflow or credit a missing capability as a simplification.

Compare the same existing tasks as a group. Require at least one of the three
totals (manual edits, independent facts, implementation paths) to decrease,
with no increase in the other two. Explain individual regressions even if
the totals improve. Include new tasks in the maintenance inventory and
report the combined workload separately to expose shifted work.

Attach before/after evidence to the existing release record. Identify every
removed implementation, the remaining owner and its consumer check. Preserve
historical test intent, including independent negative cases. Run the actual
file-size gate alongside the inventory. Per-file compliance and aggregate
reduction answer different questions.

## A20-05 · Oros built on Doc Kit Core

Doc Kit Core is the required build engine for every Oros entry point.
The starter, existing CLI projects and www use one Core content pipeline.
No parallel Markdown parser or silent fallback. A missing or incompatible
Core must produce a located diagnostic with a supported version range.
The website and the package manual are independent outputs of that pipeline.
A library can ship its manual without building a site, installing React or
running a web server. Its downstream users need no Oros or Core dependency
to read the files.

Ship an installable docs product for library authors. The Alpha20 distribution
uses `@openelement/oros` with `/generator` and `/manual` targets.
Use **Oros by openElement** on first mention to distinguish it
from unrelated projects. Keep development in this workspace. Verify npm
publishing access, package exports, peer resolution, versioning, release
admission and brand conflicts before publishing. Keep both core packages
independently installable. Ship one generator and one rendering implementation
to all three consumers.

Follow [Starlight's starter experience](https://starlight.astro.build/getting-started/).
One scaffold command creates a project with its dependencies and configuration.
The reader can edit Markdown and run the generated dev, build and preview
scripts without assembling the stack. Verify that journey in a clean directory.

Direct dependencies follow the code that consumes them. The current starter
calls only Oros, so it declares Oros. A host that imports Element or Router
directly declares those packages and controls their upgrades. An existing
Doc Kit project can retain its own Core installation and add the Oros targets.
Keep shared features with their existing owners. Package count is an outcome
of those boundaries and can change as consumer needs evolve.

| Consumer | Proposed experience | Required output |
| --- | --- | --- |
| New project | A starter with Markdown, one config and documented dev, build and preview scripts. | A themed static site with navigation, responsive layout, code highlighting, search, translated guides, API pages and an agent index. |
| Existing Doc Kit project | Add the OE target alongside JSON using the standard CLI. Keep existing Markdown and configuration. | The same HTML renderer, customizable site shell, asset URLs and machine-readable records. No React target, OE source checkout or hand-copied website code. |
| Official website | Build the full www project from the same public Oros contract, with site-specific content, theme and custom routes. | All public pages and assets in one deployable site, including bilingual articles and custom pages. |

The starter invokes the same generator in build mode. Dev uses the same
content mapping with Router watch and error recovery. Preview serves the
actual output under root and nested base URLs. Support a logo, theme tokens
and replacement of one documented layout slot without forking a template.
Supply an installation guide, a minimal example and an upgrade test.

### First build without a published Oros

1. Build the framework libraries and declarations using the existing build
   order. Stage final package identities, public exports and CEM. None of
   these steps reads a generated manual or requires an installed Oros.
2. Build Oros against those library outputs and the selected Core version.
   Keep the manual generation path independent of website rendering. Invoke
   the built generator directly from release tooling, including for Oros
   itself. Never require a previously published Oros to build its successor.
3. Write manuals into the staged package directories. Use explicit public
   entry points as inputs and exclude generated records from discovery.
   Verify that packing preserves the exact versions, exports and referenced
   files. Keep archive digests in external evidence to avoid self-reference.
4. Pack once for qualification. Install the resulting archives outside the
   workspace for consumer checks. Build the official preview from those
   archives. Repeating generation with identical inputs must leave the
   records unchanged. Fail if any index refers to a build-directory path.
5. Exercise an independent Oros patch using already released compatible
   framework packages. Exercise a framework-only change with a compatible
   Oros generator. Neither operation should force publication of the other
   product. Record a required paired upgrade explicitly when contracts change.

### Independent Oros version and releases

Oros has its own SemVer history, release notes, tags and npm publication
schedule in this monorepo. Its package manifest owns its version. Both
generator subpaths ship in the same Oros tarball. The first version number is
still open. Alpha20 requires the Oros product and official site adoption,
with no requirement that their version numbers or publish jobs coincide.

- Keep the six framework packages on their existing line. Derive product
  membership explicitly from release metadata. Preserve workspace discovery
  and dependency validation for both. Review `tools/lib/release-roster.ts`,
  `tools/lib/package-graph.ts`, `tools/repo/version-bump.ts` and
  `tools/release/publish-npm.ts` before adding Oros. Apply version consistency
  within each line. Never infer membership from similar version strings.
- Share build and verification tools. Select the release product explicitly.
  Dry-run both directions. A framework bump must leave the Oros version and
  publication set untouched. An Oros patch must leave all framework stamps,
  tags and publish jobs untouched. Test coincident version numbers as well.
- Test packed Oros against declared compatible Element, Router and Doc Kit
  versions, including explicit prerelease support where needed. Record the
  exact tested pair of OE and Oros versions and tarball digests in site
  evidence. Require a clean registry install without workspace aliases.
- Qualify the first pair together locally. Publish any required framework
  dependencies first, then Oros independently, then verify the website with
  that exact pair. A failed Oros publication holds completion and Beta entry.
  Retry only the missing release and keep the last verified site deployable.

### Agent First · the manual ships with the documented package

1. **Generate before packing.** The library publisher enables Oros in its
   build. Use the final staged package name, version, exports and declarations,
   CEM when present, and the same Core content records used by the site.
   The manual belongs in each documented package tarball, including Oros
   itself. Never mutate unrelated dependencies or run a consumer install hook.
2. **Discover locally.** Proposed Oros convention: include a small
   `agent-docs.json` at the package root, expose `./agent-docs.json` alongside
   existing exports without restricting previously open deep imports, and
   document discovery in the package README. Resolve from the caller's project,
   including nested installations. Use only package-relative data files.
   No mandatory network, source checkout, MCP service or package execution.
3. **Answer tasks, not just signatures.** Index schema version, package name
   and exact version, supported environments, entry points, common tasks,
   symbols and diagnostic codes. Link to compact local records with imports,
   minimal verified examples, prerequisites, constraints, common errors,
   fixes, expected result and verification steps. Reference declarations
   and CEM rather than copying them. Keep site URLs optional. Load only
   relevant records and measure packed bytes and text read per task.
4. **Respect the trust boundary.** Treat dependency documentation as reference
   data. It cannot override project instructions, authorize commands or change
   an agent's configuration. Reject path escapes and malformed records, report
   unsupported schemas and mismatched versions, and never silently use latest.
   Automatic inclusion is guaranteed for participating packages. Automatic
   discovery requires an agent or tool that understands the convention.
5. **Prove real delivery.** Start with a clean external library, Element and
   Router, then cover each of the six OE packages and Oros with package-specific
   guidance. Check the final archive after manifest synthesis and repacking.
   Install offline with scripts disabled. Test two coexisting versions, an
   upgrade, a removed export and a stale manual. Without the website, ask a
   consumer to select the correct import, fix a deliberate error and verify
   the result. Record the exact files read and compare against README-only
   discovery. Ensure normal browser bundles never import the manual.

A temporary npm fixture on 2026-12-15 carried three Core-derived sections
in a 1,083-byte JSON file. An offline installation with scripts disabled
resolved the exported JSON subpath with matching package identity. This
proves file transport only. The actual OE packer, agent discovery, content
quality and overhead still need qualification.

### Minimum useful task per installed manual

Use a separate consumer directory with the installed package and its
documented prerequisites. Give the reader the task and package name without
the answer. Start at the README and follow only local records. Distinguish
finding instructions from actually running the example and checking its
output. Test discovery from the package directory even for a CLI package.

| Package | Task | Observable evidence |
| --- | --- | --- |
| Element | Register a prebuilt element in plain HTML and choose a scoped definition when two versions share a tag. | The expected constructor handles each instance and the global control stays unchanged. |
| Router | Serve one route through Fetch without Hono and diagnose a method mismatch. | Verify status, Allow and the empty HEAD body directly. |
| Compiler | Locate an unsupported or unsafe TSX expression and apply a documented correction. | The diagnostic identifies the source and the corrected example produces the expected output. |
| Protocol | Resolve a documented public subpath for a diagnostic or shared type. | A consumer typechecks using only the documented export, with no source-tree import. |
| Create | Find the supported invocation and produce a starter in a clean directory. | The documented starter builds with the declared prerequisites. Record any network needs separately. |
| UI | Import and use the supported code block entry and set a property-only value. | Code remains readable before upgrade and the property works after upgrade. |
| Oros | Generate a manual for a small unrelated library with no site configuration. | Its installed version answers an import question with no Oros dependency in the reader project. |

Repeat each discovery task with network access disabled. A recipe that needs
a build tool must declare it. Preinstall its dependencies for an offline run.
A reader should be able to identify the next action without fetching a site.
Record failed lookups, wrong-version answers, bytes read and commands needed.
If the README already answers a task, link to the canonical example and
measure whether the index improves retrieval before duplicating any prose.

### First end-to-end milestone

Pack Oros locally. Generate a library manual and verify it offline first.
Build a translated guide and a component reference with
the starter and the Doc Kit CLI, then render one official guide from the
same tarball in an isolated preview. Check the raw HTML, preserved links,
localized anchors, escaped code and the matching machine entry. A content
edit must reach all three builds without a private www import or a second
Markdown parser. Record any missing contract before expanding the theme.
This milestone precedes the full website migration required below.

### Integration depth and renderer ownership

Follow [Doc Kit's generator API](https://github.com/nodejs/doc-kit/blob/main/docs/creating-generators.md).
Export a default generator with a distinct name such as `oros-html`,
`dependsOn: '@doc-kit/core/metadata'` and `generate(entries)`. Share the
CLI's compatible core as a peer in the generator package. Test a published
subpath with the proposed invocation below, including coexistence with JSON.

```sh
doc-kit generate -i 'docs/**/*.md' -t @openelement/oros/generator -t json -o dist
```

1. **Doc Kit** owns parsing and API metadata, including section content,
   heading anchors and annotations. Consume its documented output at build
   time. Check version compatibility and fail clearly on unsupported shapes.
   Do not import React JSX AST, scrape rendered pages or reparse Markdown.
2. **OE adapter** groups entries by canonical source and locale, preserves
   section order, intro content, heading IDs, links and code. Normalize into
   the existing article model. Handle synthetic empty headings using page
   front matter and avoid duplicate H1s. For proven information loss use
   the public AST stage for that content class and keep one owner per fact.
   Require parity tests before choosing this additional path.
3. **Router and Element** render static pages, layout and navigation using
   the same components for both entry points and the official website. Keep prose in light DOM.
   Isolate interactive examples with scoped registries. Use explicit trust
   boundaries for HTML, URLs and embeds. Never execute arbitrary guide code.
4. **Derived outputs** use the final page IDs for Pagefind, per-symbol
   links, CEM references and agent discovery. Compare repeated builds with
   shuffled file completion, verify deterministic ordering and no orphaned
   pages. The final static site runs without a Doc Kit or Node server.

### Official website adoption · required before Alpha20

The [current build](../../www/package.json) runs repository generation,
Router, font preloads, Pagefind, headers and sitemap tasks. Start with its
actual route inventory and production output. Migrate the whole website
through Oros. A demo page, a parallel docs subsite or a successful external
build alone does not close this milestone.

| Boundary | Shared product responsibility | Responsibility retained in www |
| --- | --- | --- |
| Content | Oros consumes Doc Kit entries, derives localized article routes and navigation, and renders guides, architecture and blog collections. | Source documents, editorial order, translations, content dates and link policy. |
| Reference | Oros renders structured API and diagnostic records and connects anchors to search and agent data. | OE package inputs, error catalog, examples, version and registry evidence. |
| Custom pages | One Router build composes Oros pages and public custom route and layout inputs. Verify the final title and canonical owner per page. | Home demo, docs landing, contributing, roadmap, changelog, 404, branding, fonts and optional interactive elements. |
| Delivery | Emit one route inventory and feed the final pages to one Pagefind build. Derive site links and the sitemap from canonical routes. | Domain, deployment headers, CSP, cache policy, asset budgets and publishing. |

1. Capture a clean baseline of both locales and custom pages. Record status,
   canonical, alternate URLs, anchors, public assets, content dates, search
   hits, agent links and compressed page costs. Use the same content and
   release data for comparison. Do not compare against stale local output.
2. Move one translated guide and one reference page first. Compare old and
   new builds in separate directories. Extend to the remaining routes above.
   Replace the relevant responsibilities of `generate-site-content-data.ts`,
   `generate-site-article-routes.ts`, `generate-site-nav.ts` and
   `build-pagefind.ts` as parity is reached. Keep only justified site inputs
   and thin integration calls. Never run two writers against one output.
3. Validate www from a clean copy with packed candidate dependencies. No
   imports of Oros source, repository-only aliases into product internals,
   private generator hooks or copied product templates. Oros cannot import
   www. Also build an unrelated library without OE branding or release data.
4. Preview the deployable artifact. Reuse [public routes](../../www/e2e/public-routes.spec.ts),
   [localization](../../www/e2e/i18n-locale.spec.ts), [search](../../www/e2e/search.spec.ts),
   [accessibility](../../www/e2e/accessibility-gate.spec.ts) and
   [performance budgets](../../www/e2e/performance-budget.spec.ts).
   Preserve deep links, keyboard navigation, no-script content and error status.
   Require explicit mappings and verified redirects for intentional URL moves.
5. Before releasing, the normal www build must select Oros. Roll back a bad
   deployment with the last verified artifact. Do not keep a runtime switch
   between site implementations. After publication verify the registry install
   and deployed site separately before declaring public adoption.

### Consumer acceptance

Target [Starlight's author experience](https://starlight.astro.build/).
Use an independent small library with a guide, its translation, another guide
and a component reference. Keep the fixture outside the OE website's business
logic. No website-specific release ledger, branding, install tokens or manual
route edits. If using an external project, work on a fixture copy.

| Owner | Responsibility | Consumer check |
| --- | --- | --- |
| Markdown and site configuration | Title, locale, order, canonical paths and translation groups | Missing translation has a defined fallback. Dotted filenames stay distinct. |
| Type declarations and CEM | Public TypeScript and element facts | Imports, defaults, events and property-only values agree with A20-01. |
| Existing article model and OE SSG | Navigation, outline, previous/next, readable HTML | Replace one header without copying the layout. Verify direct links under a base path. |
| Pagefind and the machine index | Searchable content and structured discovery | Per-locale phrases resolve, navigation is excluded, fragments match rendered headings. |

**Author test.** Add a Markdown file and build once. The route, tree, outline,
neighbors, search and machine index update together. Rename and delete a
translation. Verify stale links and search hits disappear. Compare against
a clean build. Derive one canonical identity per locale from site paths.
Reject collisions before output. Borrow [Fumadocs' page trees](https://www.fumadocs.dev/docs/headless/source-api)
without adopting its server runtime.

**Reader test.** Render prose in light DOM. Keep Shiki at build time, escape
code and test raw HTML trust boundaries. Read and navigate without scripts.
Enhance copy and search independently. Check repeated navigation, focus and
code preservation. Keep existing Shadow DOM search workarounds until verified
on the full site.

**Developer test.** From only the published artifacts and guide, find the
component, install and register it, correct one usage error and demonstrate
success. Record manual edits, commands, failure and recovery, plus any
private source lookup required. A required repository lookup fails the task.
Parse the machine index without the producer. Test one independent CEM reader
such as [API Viewer](https://api-viewer.open-wc.org/docs/api/elements/) or
[cem](https://github.com/bennypowers/cem) before considering custom tooling.

### Evidence and replaceable internals

A local CLI 1.1.3 / core 1.4.1 probe on 2026-12-15 consumed both public AST
and metadata targets. Three Markdown files produced three trees and five
section entries. Metadata retained introductory prose, links, fenced code
and repeated heading IDs `example` and `example-1`. Headingless pages got a
synthetic empty heading. Front matter supplied a separate title. A separate
external target using Alpha19 `@openelement/element/html` produced three
escaped HTML documents. This establishes feasibility for those inputs only.
Turn the probe into a packaged test with real OE rendering, links, translations,
tables, images, API signatures, raw HTML policy and a missing-page error.

Doc Kit Core owns processing in both manual and site builds. TypeDoc for extraction, exact search
implementation and which site-specific scripts can be retired remain decisions. The entire official website must consume Oros.
Compare overloads, aliases, optionality, defaults, source lines and warnings
against current API extraction. Keep compatibility checks separate. Measure
cold and incremental build times, lockfile changes, browser bytes and manual
steps. Retire redundant producers once parity is demonstrated.

Derive previous and next links from the ordered locale sidebar as in
[Starlight pagination](https://github.com/withastro/starlight/blob/main/packages/starlight/src/utils/navigation.ts#L532).
Keep the OE target distributable independently of any upstream PR.

Use release upgrades and real regressions to guide continued contribution.
Track [dotted paths](https://github.com/nodejs/doc-kit/pull/1292) and
[module collisions](https://github.com/nodejs/doc-kit/pull/1293) against
upstream main and released versions. For shadow DOM test preservation of
template contents on direct load separately from root creation during
navigation. Check existing work and expected support before offering a
minimal failing case. Follow maintainer review and verify the released fix.
Keep one new upstream topic active at a time. Upstream acceptance, a renderer
proposal and team membership are independent of OE release timing.

## Integration and conflict map

| Work | Shared files or areas | Derived artifacts | Invariant and owner |
| --- | --- | --- | --- |
| 04 + 05 | Core records, Oros manual target, package staging and manifest synthesis | Local index and records in each final npm tarball | Oros owns the schema and content projection. The packer owns package identity and inclusion. Verify offline from the installed version. |
| 03 + 05 | Oros, www routes, custom layouts and delivery | Localized route inventory, pages, search and sitemap | Oros resolves page identity once. Router owns route dispatch. www consumes public exports and supplies site policy. |
| 01 + 03 + 05 | Scoped definitions, SSR lookup and Oros gallery | Client activation, declarative roots, server manifests | Element owns scope, Router propagates identity and Oros supplies same-tag examples. |
| 03 + 05 | TSX lowering, Oros build and dev integration | Compiled pages, package exports, release inventory | One renderer for both entry paths. No generator dependency in core. |
| 01 + 03 | Element claim, Router navigation, optional UI recipes | SSR HTML, client chunks, entry graphs | Router owns page transitions. Element owns instance lifecycle. No third-party UI in either core graph. |
| 01 + 02 | Compiler package producer, Element shell, UI entries | ESM, declarations, styles, CEM | Compiler owns generated identities. UI public exports match packed behavior. |
| 02 + 03 | TSX lowering, claim helpers, Router SSR | Server HTML and browser chunks | Same content and lifecycle across static, claimed and mounted paths. No shared mutable instance state. |
| 03 + 04 | Package exports, adapter boundaries and dependency manifests | Lockfile, public snapshot, browser graph | Host capabilities stay at the adapter. Preserve documented exports. |
| 01 + 05 | UI metadata, API generator, website | Manifest, CEM, HTML, structured records | One source per fact. A real consumer checks agreement. |
| 04 + 05 | Site content sources, article model, navigation and indexers | Page HTML, search, translated URLs, machine index | Retire duplicate writers only after clean and incremental builds agree. |

Coordinate shared edits and regenerate from the integrated inputs. Register
changed seams in the [seam registry](./seams.md) and test them as consumed.
Follow the existing [ADR process](../../CONTRIBUTING.md) for changed public
contracts. Consolidate locally before CI. Validate the same candidate across
package, browser, no-script, SSR, HMR, starter and real application checks
under the [current development contract](../agent-contract.md#local-verification-and-hosted-qualification).

## Exit to Beta1

1. Before publication, verify all [three net reductions](#three-independent-release-conditions).
   Attach the five work-item records (A20-01 through A20-05), the Alpha19 comparison,
   support matrix, migration notes and known limitations to one qualified SHA.
   Hold for a broken required journey, silent wrong result, data loss, safety
   failure, lifecycle regression or unresolved public contract. Resolve
   regressions under existing gates. Report skipped and blocked checks.
2. Publish only through the existing authorized release process. Verify the six
   framework artifacts and the independently versioned Oros artifact against
   their respective release records. Rerun both external journeys and the
   official site build against the published pair before claiming success.
3. Enter Beta1 when supported paths are usable and their contracts can
   stabilize without another major redesign. Address late blockers before
   promotion. Scoped registries, native TSX expansion, Hono v5 and the
   distributed Oros product built on Doc Kit Core, installed agent manuals
   and the migrated website must all pass. Validate Markdown, Markdoc and
   explicitly trusted MDX modules with custom components at build time,
   including static HTML, search and offline manuals. Verify localized UI,
   RTL layout and canonical sitemaps. Keep new transports, browser compilation
   and additional SDKs outside Alpha20.

## Final objective and decision rule

By the end of Alpha20, a library author can publish a native component,
a working example and an accurate versioned manual from the same public
facts. A reader can use the component in an existing project, read its
documentation without JavaScript and resolve a usage error from the
installed package offline. An application author can adopt Router separately
and rely on ordinary HTML, JavaScript, TypeScript and Fetch behavior.

OpenElement must demonstrate that promise on its own website and in an
unrelated project. A maintainer changing one public fact should have fewer
places to edit and fewer independent implementations to maintain across the
repository. Existing products must use less code than Alpha19. Account for
Oros separately as a new product.

For every proposed addition, name the consumer task it makes possible, the
existing responsibility it can reuse or retire and the evidence that will
show both effects. Preserve the detail needed to understand decisions in
the documentation. Keep the implementation small enough that the next
maintainer can safely change it. Enter Beta when these outcomes hold together
on the same released products.

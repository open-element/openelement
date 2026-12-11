# ADR-0190: Generated component capabilities, package islands, and property seeds

- Status: ACCEPTED (consolidated reading of previously accepted decisions)
- Date: 2026-12-11
- Decision authority: the owner gave D1/D2/D3 direction on 2026-11-16 and
  approved ADR-0182 verbally in the 2026-11-19 review. Execution-plan §18 is
  the approved carrier for the 2026-11-20 remediation, including the delegated
  authority in §18.7. The proposed §17 is the historical draft.
  [Approved carrier](https://github.com/open-element/openelement/blob/e655a0bab6f1396f4ed1a10208794e51e592b0ce/docs/architecture/alpha16-18-execution-plan.md#18-dated-amendment-2026-11-20-owner-approved-remediation-of-pr-1804)
- Supersedes ADR-0182 as the maintained record of those decisions. The draft,
  migration records and all amendments remain at their immutable revision.
  [Full historical record at 2cce0ab](https://github.com/open-element/openelement/blob/2cce0ab1ba90ddffd52e115f68d7d443440bf103/docs/adr/ADR-0182-function-component-capability-api.md)

## Context and decision

Alpha16 already had a generated native custom-element shell, DSD producers and
a retained-instance ledger. The workspace UI package still needed that lane
for its published islands. Authors also needed a typed host environment,
owner-scoped capabilities and a faithful seed for declared property-only values
used by SSR. The three decisions let the first-party UI exercise the same
compiler, generated runtime and host artifact as application components.
[Earlier lifecycle decision](./ADR-0180-function-component-lifecycle-intrinsics.md) ·
[SSR and retained-instance decision](./ADR-0181-generated-element-ssr-and-retention.md)

| Decision | Accepted scope |
| --- | --- |
| D-18a / D1 = A | Extend existing generated-island admission to workspace package modules. Migrate the three docs-site UI components inside Alpha16, subject to its release gates. The migration train also converted dialog, dropdown and input. |
| D-18b / D2 | Deliver the experience-edition capability API through compiler-erased, binding-provenance-checked intrinsics and the existing retained setup. Stable author API promotion requires consumer evidence under ADR-0174 G3 and a separate owner decision. Component-instance refs remain future scope. |
| D-18c / D3 = B | Carry admitted, declared property-only values through one JSON seed on the generated host artifact. The owner permanently excluded the HTML trust brand and non-JSON values from the crossing. |

Interface deltas belong to the implementing change and its regenerated public
snapshot with the applicable owner review. The experience-edition decision
neither freezes the generated ABI nor establishes a compatibility adapter.
Broad class-authoring retirement had separate authority. The later reactive
contract governs `computed` and field-level prop invalidation.
[Compatibility](./ADR-0174-generated-code-runtime-and-compatibility.md) ·
[Class-authoring decision](./ADR-0173-component-execution-and-composition.md) ·
[Reactive contract](./ADR-0183-one-reactive-contract.md)

## D-18a — Package islands and SSR identity

Package modules enter the existing island scan and admission. For a generated
shadow host with an SSR producer, package metadata publishes
`openElement.ssrHostExport` from the compiler result. Router converts the
published name to the same producer identity used for local modules and pairs
the constructor with that export. The compiler owns the name. A package name,
tag or filename cannot supply a substitute naming convention. A generated
light root with a content producer carries a shell-internal descriptor fact
that exposes static `__ssr` on the constructor. The renderer uses the admitted
constructor, invokes its producer and serializes the host and its attributes.
Missing registration and invalid producer output fail closed.
[Package declaration reader](../../packages/router/src/vite/internal/ssg/package-island-decls.ts) ·
[Light-root renderer](../../packages/element/src/internal/compiled/server/light-root-serialization.ts)

The migration retained the tags and their browser contracts while replacing
the six exported classes with authored functions. The generated entry owns
registration and the generated manifest/CEM declares each emitted element.
Consumers obtain the registered element constructor through the custom-element
registry. The public `registerOpenUi` helper has been retired. ADR-0186 and
ADR-0187 govern the later precompiled-package contract, its validation and the
supported producer entry.
[UI exports](../../packages/ui/src/index.ts) ·
[Package ABI decision](./ADR-0186-component-abi-metadata-and-version-range.md) ·
[Package producer decision](./ADR-0187-component-package-producer-entry.md)

| Migrated tag | Consumer contract and public disposition |
| --- | --- |
| `open-theme-toggle` | Retains theme priority, document convergence, click-only persistence, `open:theme-change` and the named parts. SVG icon creation and claim use namespace-aware DOM operations. |
| `open-code-block` | Retains clipboard behavior, the copy part, and copied/failed feedback. The declared `copyLabel` change drives feedback and teardown cancels the pending reset. |
| `open-dialog` | Programmatic open and close use the declared `open` property. The old `show()`, `close()` and `toggle()` methods retired. Maintains focus containment, close-event behavior and the generated DSD host. |
| `open-dropdown` | The property-only `anchorName` survives. The old `anchorStyle` signal retired. Native popover, CSS anchor positioning and focus return remain the product contract. |
| `open-button` | Retains `open-click`, the form submit/reset and disabled behavior, the control part and the SSR link/button branch. The old `buttonMode`, `linkHref`, `linkTarget`, `linkRel` and `linkAriaDisabled` signals retired. |
| `open-input` | Retains FormData participation, required validity, reset/restore, effective disabled state, parts, labels and input/change/focus/blur events. The old `inputId` and `noLabel`, `noError`, `idAttr`, `errorIdAttr`, `ariaInvalidAttr`, `requiredMark`, `describedByAttr` members retired. Shadow-local IDs are static. |

The shell owns form state and validity. The button emits one control branch,
so slot content follows the visible anchor or button. The same stylesheet
asset serves multiple island importers. The style-plan join uses its
registration key and preserves the declared sheet order. Popover focus events
are observed on the retained shadow root. Activation replaces the previous
listener set and increments a generation guard for stale queued work.
Teardown clears the wiring. The dialog checks current `:modal` membership
before using its retained session state and re-enters a lost top-layer session.
[Style ownership](../architecture/compiler-and-element-runtime.md#render-and-claim-a-host) ·
[Dropdown wiring](../../packages/ui/src/dropdown-machine.ts) ·
[Dialog session](../../packages/ui/src/dialog-machine.ts) ·
[Form consumer](../../tests/fixtures/router-ui-dogfood/e2e/ui-form.spec.ts)

## D-18b — Lifecycle, context and references

Binding provenance recognizes direct supported uses of the authored imports,
including aliases. The compiler erases the intrinsic into the existing setup
or owner channel. Runtime stand-ins throw `JSX_OUTSIDE_COMPILER`. Lifecycle
hooks belong to the retained root or a retained hostless owner. Recipe/list
bodies and non-retained positions receive the existing authored-span refusals.
ADR-0181's 2026-11-21 ledger amendment extends retained ownership beyond the
original depth-one scope. The root owns the transaction, and retained owners
at any depth can participate.
[Authoring contract](../architecture/tsx-author-candidate-contract.md) ·
[Owner lifetime evidence](../../packages/compiler/__tests__/semantic-ir/generated-element.root-instance.browser.test.ts)

| Intrinsic | Current contract |
| --- | --- |
| `onConnect(cb)` | Runs on each connection before the generated DOM region mounts or claims. The callback may return connection cleanup. A disconnect aborts that connection's signal before its cleanup runs. A reconnect gets a fresh signal and reuses retained setup. |
| `onDispose(cb)` | Runs once on instance teardown after connection cleanup. The instance teardown signal is already aborted when the callback runs. |
| `onPropertyChange(cb)` | One retained registration observes committed changes to declared rows through either property or attribute writes. Equal writes and initial setup produce no notification. The event includes `name`, `value` and the instance-lifetime signal. Every registered listener runs and the first thrown error surfaces. |
| `ref<T>(callback?)` | The retained node handle attaches through an intrinsic JSX `ref`. Attach sets `current`. Detach runs the returned cleanup before the null notification and clears the handle. Claim and reconnect reuse the handle. A tracked read of `current` is refused. The server path skips attachment and notification. |
| `useHost()` | Delivered in Alpha16b. It lowers to one read of the existing owning-element field, with identity fixed for that instance. Arguments, type arguments and reassignable bindings fail with `OEC9042`. A same-named local function keeps ordinary lexical semantics. A rendered server slot requiring the host fails with `OEIR_LEAF_MISSING_VALUE: host`. |
| `onError(cb)` | Registers a synchronous client error handler on the owning generated element. Its phase, rollback and recovery policy is below. |

Lifecycle, change and error callback environments carry `host`, `signal` and
`states` (the element's `CustomStateSet`). A hostless owner sees the nearest
enclosing generated element host. Zero-argument callbacks remain valid.
Connection signals and teardown signals serve distinct lifetimes. Dropdown
wiring uses activation-time replacement and its generation guard directly.
[Lifecycle declarations](../../packages/element/src/internal/core/compile-lifecycle.ts) ·
[Lifecycle consumer](../../packages/compiler/__tests__/semantic-ir/generated-element.lifecycle.browser.test.ts) ·
[Ref consumer](../../packages/compiler/__tests__/semantic-ir/generated-element.ref-handle.browser.test.ts) ·
[Host-access compiler cases](../../packages/compiler/__tests__/semantic-ir/generated-element.use-host.test.ts)

Generated `provideContext(context, read)` registers a thunk within the owner tree.
`useContext(context)` returns a persistent consumer-local signal for a token
with a declared default. The nearest provider shadows its ancestor for that
subtree, and sibling owners stay isolated. The runtime rereads providers on
connect and declared-row changes and re-establishes connections on reconnect.
Each SSR render has its own context scope. The author imports the provider
intrinsic from `@openelement/element/lifecycle`. The package root's
`provideContext(host, context, value)` remains the host-side helper and returns
an unsubscribe function. The owner accepted the two signatures and the
import-path distinction. Renaming either would create another public delta,
and a diagnostic would need to guess intent.
[Browser context cases](../../packages/compiler/__tests__/semantic-ir/generated-element.context.browser.test.ts) ·
[Server context cases](../../packages/compiler/__tests__/semantic-ir/generated-element.context.test.ts)

## Amendment (2026-11-25): `16b-EB` fallback and recovery

The owner chose the existing host identity and ordinary retries for Alpha16.
Failed connections can retry on reconnect. Caught updates and events keep
their sources active for subsequent operations. The owner approved partial
migration of the old boundary capability within this scope.

| Client phase | Capture and recovery |
| --- | --- |
| Connect (setup, mount and connect replay) | The shell rolls back the attempt before reporting. It releases resources opened in that attempt and destroys a failed first instance. Ordinary reconnect creates a new attempt. |
| Claim | The same connection catch releases attempt-local resources and preserves borrowed DOM. A failed reconnect keeps the retained instance for retry. |
| Update | Generated refresh subscriptions use `guardUpdate`. Reporting a failure leaves the subscription live for the next write. |
| Event | Generated DOM listeners use `guardUpdate`. Reporting a failure leaves the listener live for the next event. |

Handlers receive `{ host, signal, states, error }` with the original thrown
value. The signal is the failed connection's scope for connect/claim and the
instance-lifetime scope for update/event. Without a handler, the original error
propagates. A handler's own throw surfaces after applicable rollback.
Registrations belong to the instance. Synchronous work owned by the element
and its admitted retained hostless setups is in scope. Async rejections,
cross-custom-element client capture, a new fallback identity and a public
reset API are outside the accepted boundary.
[Shell connection and rollback](../../packages/element/src/internal/compiled/generated-element/shell-class.ts) ·
[Client error cases](../../packages/compiler/__tests__/semantic-ir/generated-element.error-boundary.browser.test.ts)

On the server, admitted nested expansion reports a thrown value to the
render-level `RenderToStringOptions.onNestedFailure` callback when supplied
and emits the caller's literal fallback under the existing host identity. If
the reporter returns, healthy sibling expansion continues. When the reporter
is absent the original throw propagates. The generated client claims the
literal fallback through its ordinary node-ownership rules. The render
expander owns this catch. A widened producer host-record argument was
rejected after it broke the generated wrapper and eliminated DSD from the
site build. The existing producer ABI remains in force.
[Server expansion](../../packages/element/src/internal/compiled/server/render-pipeline.ts) ·
[Generated light composition and fallback](../../packages/element/__tests__/compiled-server/generated-light-composition.test.ts)

The server suite compares a throwing expansion's fallback with the same host
rendered without expansion, checks the original error and proves a healthy
sibling still expands. The compiler browser suite compiles the fallback,
claims the same parsed nodes in Chromium and checks a later live update.
The supplemental three-engine claim probe preserved node identity on
`03e1e07e2eb87d703a9e8efbc56e6108f91472e9`.
[Standing browser proof](../../packages/compiler/__tests__/semantic-ir/generated-element.error-boundary.browser.test.ts) ·
[Landed-candidate probe](https://github.com/open-element/openelement/pull/1812#issuecomment-7158207745)

## Public entries and runtime cost

| Element entry | Public surface for this decision |
| --- | --- |
| `./lifecycle` | `onConnect`, `onDispose`, `onPropertyChange`, `provideContext`, `ref`, `useContext`, `useHost`. This side-effect-free author facade supplies fail-closed stand-ins. Compiler output erases the calls. |
| `./document-services` | `deepGetElementById`, `ensureDeepFragmentNavigation`, `ensurePreHydrationClickCapture`. Router's generated document entry invokes the needed installers before scheduling islands. Importing the facade performs no install. |
| `.` | Includes `onError` and `useHost`. `onError` is root-only. The root's `provideContext` is the host-side helper described above. |

Both public facade targets are outside `internal/` under ADR-0137.
`./internal/compiled/leaf-runtime` is the emitted-code entry and remains a
named internal deviation owned by ADR-0177. ADR-0184 retired `./base`,
`./client-only`, `./no-blocks`, `./internal/compiled/runtime` and the
installer side effects. The package now declares `sideEffects: false`. The earlier graph cost of an
authored root import described the retired runtime. Neither the retirement nor the existence of the
remaining facades is a stable-API commitment.
[Package exports](../../packages/element/package.json) ·
[Public interface snapshot](../release/public-interface-snapshot.json) ·
[Public entry rule](./ADR-0137-public-package-ownership-boundaries.md) ·
[Internal deviation](./ADR-0177-internal-artifact-resolution-subpaths.md) ·
[Alpha17 retirement](./ADR-0184-alpha17-emitted-runtime-entry-retirement.md)

## D-18c — JSON seed gate, identity and exclusions

The JSON seed landed at `17cd3cd57` for declared property-only arrays and
objects. ADR-0181's A5 amendment extends the same channel to property-only
string, number and boolean rows. Attribute-backed primitives keep their
declared attribute wire. The serializer writes a single escaped
`data-oe-prop-seed` object on the existing host tag. The compiler emits the seed carrier only when a descriptor has an eligible row.
The descriptor also gates each row on read. The payload is a bare object, with an implicit first format
version. Any grammar change requires explicit versioning.
[Primitive extension](./ADR-0181-generated-element-ssr-and-retention.md#amendment-2026-11-23-property-only-primitives-join-the-ssrclaim-prop-seed-a5) ·
[Seed producer](../../packages/element/src/internal/compiled/generated-element/shell-prop-seed.ts)

- The producer seeds supplied own data properties, including a supplied value
  equal to its default. An omitted or `undefined` value leaves the default.
  Supplied accessors are read by the content path only when the leaf needs
  them, so those values have no seed. A bare JSX boolean seeds `true`.
- The shell validates the whole payload before writing any row, assigns the
  values before setup and consumes the attribute once. A pre-upgrade browser
  write overrides its corresponding seed row. A descriptor with no seedable
  row leaves the marker inert. The marker is shell-owned, outside static claim
  attributes. An equal DOM seed is adopted without a generated DOM write.
- Invalid JSON, a non-object, an unknown key or a non-seedable declared row
  raises `OEIR_SHELL_PROP_SEED_MISMATCH`. Type mismatch uses the ordinary
  `OEIR_SHELL_PROPERTY_TYPE_MISMATCH` guard. Those failures occur before
  connection capture. The DOM/structure mismatch keeps
  `OEIR_LEAF_CLAIM_MISMATCH`. The producer raises
  `OEIR_LEAF_UNSEEDABLE_PROPERTY` when a supplied value cannot encode
  (for example, a cycle or a top-level result dropped by JSON).
- A seed value is assigned as a declared property, with the same trust as a
  direct write. There is no merge sink and nested own keys such as
  `__proto__` and `constructor` remain data. A successful seed restores values
  through the declared wire. JSON round-tripping does not preserve caller
  object identity.
- The owner permanently excludes `trustedHtml` and non-JSON-encodable values.
  The in-process HTML brand is based on object identity. JSON cannot reconstruct
  it, and producing markup or issuing a second brand would create a second
  trust path. Structured article bodies belong to their separate build-time
  design. This exclusion is permanent rather than a postponed transport.

[Shell consumer](../../packages/element/src/internal/compiled/generated-element/shell-properties.ts) ·
[Seed wire, validation and hostile-payload cases](../../packages/element/__tests__/compiled-server/generated-prop-seed-hardening.test.ts) ·
[Producer and claim parity](../../packages/element/__tests__/compiled-server/generated-host-props-seeding.test.ts)

## Rationale and alternatives

The P7 basis is platform ownership first. The existing Custom Element and
`AbortSignal` carry host identity and lifetimes. Context follows owner scopes.
Package exports provide the two narrow facades. The existing host artifact
carries the single seed, with its ordinary server escape rules. The compiler
pays for intrinsic lowering and emits participating channels on demand.
Document installers are explicit calls. The generated and server owners keep
their existing responsibilities.

Hook-order slots and a second lifecycle engine would require parallel instance
state, while the intrinsic model follows named bindings and retained setup.
React timing is outside the node-ref contract. A per-property HTML attribute
dialect would duplicate descriptor-aware serialization. A raw markup string
or a reconstructed brand would weaken the trust boundary. For dropdowns the
native popover and CSS-anchor model satisfies the behavior without a JS
positioning engine. Zag remains the behavior-layer choice for components
that need menu or combobox semantics, as used by the site's search combobox.
[Prior art and rejected implementations in the full record](https://github.com/open-element/openelement/blob/2cce0ab1ba90ddffd52e115f68d7d443440bf103/docs/adr/ADR-0182-function-component-capability-api.md)

## P5 retirement conditions

These are artifact predicates at one reviewed SHA. The owner records the
disposition with the listed evidence.

| Surface | Retirement condition and evidence |
| --- | --- |
| `onError`, `onPropertyChange`, `env.states` channel | The replacement authoring model is delivered and the tracked interface no longer lists these names or channels. Verify `gate:source` and `gate:release`. Record `16b-MN` and the snapshot. |
| `useHost` | A canonical author-visible element accessor supplies the same owning-element identity. Replace the spelling with that accessor. |
| `./lifecycle` | All shipped intrinsics are reachable from the root surface alone and the subpath is absent from the snapshot. Verify `gate:source`. Record `16b-MN` and the snapshot. |
| `./document-services` | The shell owns both document installs for an all-generated page, the Router service wrapper is deleted with the facade and the snapshot omits the entry. Verify `gate:source`. Record `16b-MN`, the snapshot and the existing seam row. |
| Workspace-package island admission | Every applicable production app reports P1 `MET` at one clean SHA and package and local scans carry the same lane fact. Verify `gate:source` and `gate:packed`. Record `16b-MN` and the browser-entry-graph evidence. |
| `data-oe-prop-seed` | A canonical replacement seed contract supersedes the carrier, or the capability is removed. Verify `gate:source`. Record `16b-MN` and the M09-2d amendment. |
| Internal leaf runtime entry | The original condition requires precompiled distribution to replace the closed entry and zero emitted imports, with `gate:source` green at one SHA and the `16b-MN` row recorded. ADR-0177 owns the operative internal-subpath condition, including graph, resolver and snapshot evidence and the release and packed gates. |

Alpha17's executor retirement changed the graph evidence. Audit RK-01 retired
the old executor-entry predicate. The v2 graph now verifies structural integrity
and Hono absence for applicable production apps. This changes the artifact used
for P1 and leaves the package-admission retirement condition in force.
[P1 applicability](../architecture/p1-applicability-record.md) ·
[Seam registry](../architecture/seams.md)

## Approved site SLO

The official-site raw client-JS limits are `totalJsKB: 408` and `islandKB: 84`
in KiB. The owner ratified total increases 344 → 376 for the first generated
islands and 376 → 408 for the `open-search` migration. The latter measurement
was 390.0 KiB. The decision asks for a new measurement at the P1 end state,
when the executor is out of the shared chunk. Tightening the SLO requires
lowering the enforced value. Whole-page HTML, first-view CSS and other
report-only dimensions are separate.
[Enforced budget and measurements](../../www/site-budget.ts)

## Decision evidence and sign-off boundaries

- The 2026-11-20 local re-record at
  `f514c1290539993f9bdbeca9b02b6f99ca0a4dff` reports the then-current P1–P5
  observations, a packed consumer run with 9 passes and no failures, and a
  site run with 1,092 passes and two retry-cleared flakes. Earlier local
  migration counts remain advisory. The re-record's clean-revision and
  artifact details, the limits of its P2 attribution and P5 census, and
  the unmeasured follow-up commit are preserved with their original scope.
  [Full local evidence and commands](https://github.com/open-element/openelement/blob/2cce0ab1ba90ddffd52e115f68d7d443440bf103/docs/adr/ADR-0182-function-component-capability-api.md#evidence-re-recorded-2026-11-20)
- The 2026-11-25 §13.5 signature on #1813 applied to
  `de91f965b9207416413b99a8d5efab5dffa033a1`. After an independent rerun, the
  owner separately signed the five P5 rows on landed #1814 at
  `e655a0bab6f1396f4ed1a10208794e51e592b0ce`, accepting `16b-EB` as partial
  within the documented scope. The five rows concern lifecycle, the scoped
  error boundary, context, retained node references and the migration
  record. The dated signatures apply to their respective revisions.
  [Earlier review](https://github.com/open-element/openelement/pull/1813) ·
  [Landed matrix](https://github.com/open-element/openelement/pull/1814#issuecomment-7161223186) ·
  [Owner signature](https://github.com/open-element/openelement/pull/1814#issuecomment-7161266060)
- The decision, its implementation evidence and the owner's P5 acceptance
  have separate scopes. Exact-SHA M12/M13 qualification, milestone exit and
  publication each follow their release authorities.
  [Current capability inventory](../architecture/alpha16-capability-inventory.md) ·
  [Release verification contract](../architecture/alpha16-18-execution-plan.md)

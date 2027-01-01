---
status: active
topic: Runtime architecture
summary: How the compiler, generated custom elements, server renderer and Router share component and DOM ownership.
---

# Compiler and element runtime

An island has a server renderer, a browser module and a native custom-element tag. The compiler owns the component's structure. Router chooses the delivery strategy and registers the constructor. The browser owns upgrade, element identity, shadow roots and form association.

## Compile a component

The TypeScript frontend resolves each binding in lexical scope and records the source location of each expression. Generated modules contain the instructions for mounting DOM, claiming server-rendered DOM, updating bindings and disposing resources. A change to a property or signal updates its dependent bindings. Unsupported source produces a located compiler diagnostic. The [scope resolver](./m03-scope-resolution.md) and [expression lowering contract](./m03-expression-identity.md) describe the compiler's inputs.

The component body lives in its declaring module. A generated element's descriptor carries platform facts such as its tag, properties, root and styles. The server render entry and the browser claim entry are separate consumers of those facts. [IR, ABI and wire boundaries](./compiler-ir-and-abi-boundary.md)

### Reactive reads and component ownership

- Read `props.name`, `signal.value` or `computed.value` at the JSX binding that depends on it. An ordinary local that captures the value beforehand is a snapshot. Use `computed(() => ...)` for a retained derived value. A bare JSX attribute is a static fact, while an expression supplies a dynamic binding. [Reactive contract](../adr/ADR-0183-one-reactive-contract.md)
- Declare immutable facts such as a shadow child's ID in JSX. Claim verifies static attributes in parser order before activation. Use a ref or a DOM read after the region exists to find an owned node. `onConnect` runs before mount or claim of the region.
- Hook setup belongs to a retained component. A nested retained component can own hooks at any depth. A recipe or list body has no such component setup owner. Cleanup returned to `onConnect` runs on disconnect. `onDispose` runs when the retained instance is destroyed. [Lifecycle intrinsics](../adr/ADR-0180-function-component-lifecycle-intrinsics.md)
- Providers and readers follow the retained owner tree. A provider shadows the same token in its own subtree. Server rendering creates a separate scope for each render. A node `ref()` is a handle attached through JSX. Reading its `current` in a reactive binding is refused. [Context and refs](../adr/ADR-0190-generated-component-capabilities.md)

### Errors and fallback

The generated element's `onError` reports synchronous connect, claim, refresh and event failures within its scope. A failed connection attempt releases the resources it opened before reporting the error. A later ordinary reconnect can retry. After an update or event failure, the subscription or listener remains live. Client capture ends at the custom-element boundary and asynchronous rejection is outside this channel.

During an SSR render, the render-level `onNestedFailure` option reports an admitted nested expansion's failure. A caller that supplies a reporter can supply literal fallback children for the existing host identity. The generated client claims that fallback under the same identity. With the reporter omitted, the original throw propagates. [Fallback and recovery decision](../adr/ADR-0190-generated-component-capabilities.md#amendment-2026-11-25-16b-eb-fallback-and-recovery)

### Direct driver capability boundary and generic fallback

`directElementFactory` selects one of six lightweight drivers before the generated element tail falls back to the generic shell (`createGeneratedElementClassWithFeatures` / `createGeneratedLightElementClassWithFeatures`). Direct drivers skip tracked host props and the generic feature shell; the projection-backed drivers also skip recipe construction (the client-only light recipe driver keeps its lightweight recipe envelope). The generated leaf mount/claim body owns ref attachment and cleanup on the same projection scope.

Setup `ref<T>()` handles, `ref<T>(callback)` notifications and JSX `ref` attributes are admitted on the direct lane, including inside static and conditional subtrees (a ref inside a list entry template is refused by the leaf generator itself). A top-level `effect(fn)` is lowered to a zero-argument connect hook and stays direct; connect hooks are replayed from the retained `createInstance` setup record by every direct driver. Reading `ref.current` in an event handler works and remains non-reactive.

| Selection fact | Direct factory |
| --- | --- |
| Open shadow root, production client bundle, no client styles, no declared props/props parameter, env-receiving connect hook | `createDirectShadowClientLean` |
| Open shadow root, production client bundle, no client styles, no declared props/props parameter, no env connect hook | `createDirectShadowClient` |
| Open shadow root, production client bundle, no client styles, scalar-property shortcut, unscoped | `createDirectScalarShadowClient` |
| Open shadow root, any other admitted rowless shape (dev/non-client-bundle, or client-only shadow with client styles) | `createDirectShadowElementClassWithProjection` |
| Light root (or absent root), production client-only island (`ssr: false`), rowless | `createDirectLightElementClass` |
| Light root, production client bundle, SSR-enabled (`clientOnly` false), scalar-property shortcut, unscoped | `createDirectScalarLightElementClass` |
| Anything else | Generic generated-element shell |

The scalar-property shortcut requires `clientBundle: true`, no client styles, a named props parameter (not destructured), no `propsPattern`, and every declared property to be a scalar (string/number/boolean) with an attribute, no reflection and no parameter default. The rowless lane requires no declared properties, no props parameter or pattern, no required props and no `requiresPropsChanged`. A non-production component with an authored props parameter is rejected by `allowDirectDriver` before factory selection.

| Component fact | Why the component falls back to the generic driver |
| --- | --- |
| `formAssociated: true` | Form association needs `GeneratedElementForm` and `ElementInternals`. |
| Module has more than one component | Direct drivers admit one module root component. |
| `provideContext` / `useContext` (`hostFeatures.context` or context resources/providers) | Context needs the context host channel and retained owner scope. |
| Retained instance ledger/composition (`hostFeatures.ledger`) | The direct lane has no ledger feature hooks. |
| Reusable JSX values (`component.recipes.length > 0`) | Reusable recipes need recipe insertion and children handling. |
| `useContext` / `useHost` or any resource outside `signal`, `computed`, `local`, `ref` | Only those setup resources are carried by the direct instance record. |
| Lifecycle hooks other than connect (`onDispose`, `onPropertyChange`, `onError`); env-receiving connect hook outside production client bundles or reading `env.states` | Direct drivers carry only the zero-argument connect replay and production env hooks without states. |
| Root tree contains a component reference, insertion site, children projection, custom-element tag (`-`), or `<slot>` outside a production open-shadow root | Direct leaf projection admits intrinsic elements only, with slots limited to production shadow roots. |
| Dynamic `html` channel (`innerHTML`) | Direct admission fails closed; the function frontend also rejects `innerHTML` sinks with `OEC9044` before selection. |
| `reflect: true`, property-only/non-scalar properties, props-parameter defaults, destructured props, scoped scalar island, or client styles on the scalar lane | Direct drivers omit tracked/reflected properties and generic property rows; only the scalar-property shortcut is supported. |
| Closed shadow root (`shadow-closed`) or no generated claim (`rootClaim` false) for a shadow/scalar island | Direct roots support open shadow/light only and claimable shadow roots. |

## Render and claim a host

- The component's sidecar declares its root, property channels and styles. TypeScript supplies property names and types. The compiler checks the declarations against the root function and emits a descriptor for the custom-element shell. Package islands publish the corresponding compiler facts in the package manifest. The generic Custom Elements Manifest describes their public platform surface.
- The server emits light DOM inside the host or a declarative shadow template for a shadow root. The browser adopts the matching nodes and attaches event handlers and reactive updates. `delegatesFocus` belongs to the shadow root. Declared shadow styles must reach the same root at render and upgrade.
- String, boolean and number properties follow their declared attribute and reflection rules. Declared property-only arrays and objects can cross the HTML boundary through the generated host's JSON seed. The shell consumes that seed on upgrade. The server renders from the same JSON snapshot, reading nested getters once. Array holes and explicit undefined array entries would become null in JSON. The host rejects these with `OEIR_LEAF_UNSEEDABLE_PROPERTY` before emitting HTML. An explicit null survives. In-process list rendering and client property updates retain native sparse array semantics. An HTML trust brand cannot be reconstructed from JSON.
- A connection owns its listeners and subscriptions. Disconnect ends that connection. Retained setup and owned DOM can survive reconnect. The claim checks the retained structure before reconciling changed properties. Full disposal releases the retained instance. The [seam registry](./seams.md) lists the browser regression tests for failed claims, retry and cleanup.
- A form-associated element obtains one `ElementInternals` record. Value-bearing controls publish their value and validity through it. A submit button can be form-associated without contributing a value. The form supplies validation, cancellation and submission behavior.
- A generated form-associated component can reflect its authored disabled property to the native disabled attribute. A fieldset changes the effective state independently. The shell projects that state onto the shadow control marked `data-form-disabled`.
- During claim, an HTML input keeps its draft while the model still equals the server default. Marking a shadow input with `data-form-value` also publishes that draft to the form host before event replay. Later model changes update the live value. The generated form host resets to its declared value default. [Form and claim guards](./seams.md) and [ADR-0201](../adr/ADR-0201-form-state.md).

### Styles and HTML trust

Router resolves declared styles through one style plan. The server emits marked stylesheet links for a declarative shadow root and uses the document style sink for light roots. Claim reads the existing links and retains their identity. A client-only shadow root adopts its declared sheet through the compiled style scope. A light root inside a shadow template cannot receive document styles. Use slot projection or a nested shadow root for that composition. [Shadow rendering and styles](../adr/ADR-0181-generated-element-ssr-and-retention.md)

## Deliver and verify an island

Router derives an island's admission from compiler or package metadata. Generated entries register their constructors and import the document services they use for pre-upgrade interaction and deep fragment navigation. Hydration policy determines when each island activates. Capture requires an explicit list of island tags. The nearest declared host owns the interaction. The replay hook delivers captured interactions after a successful claim or mount, then releases the capture state.

For each applicable production build, check the emitted browser graph for reachable Hono modules. Browser tests exercise connection lifetime, foreign-tag registration, server rendering and ownership of the parsed nodes. The packed consumer verifies the emitted constructors and standard Custom Elements Manifest in an external installation. [Graph coverage and commands](./p1-applicability-record.md) · [Interop acceptance](../integrations/web-components-interop.md)

## Qualification

For each affected capability, record the owner, scenario, observable behavior,
limitations and result at the [reviewed commit](./security-and-release-engineering.md#evidence-provenance).
Changes to supported capabilities require a recorded disposition and owner
approval. Use the [gate descriptors](../../tools/repo/gate.ts) to
select the applicable checks.

| Gate | What to verify |
| --- | --- |
| G1 | Typecheck authored code and check refusal codes and source locations. Mount, update and dispose generated components in a browser. Exercise both supported [server await positions](./m14-full-await-definition.md) and exclude server-only code from browser entries. |
| G2 | Run a stateful hostless list through SSR, claim, update and disposal. Check independent owners, keyed identity, current handlers, subscriptions, focus and selection. Verification must leave DOM untouched. Failed activation releases resources but may leave an earlier dynamic write. [List seed states](./m08-list-wire.md#41-permitted-seed-state-the-single-m08-definition) |
| G3 | Before freezing an API or recommending a starter default, install candidate tarballs outside the workspace without aliases. Verify public imports, types, runtime ownership, exports, declarations and packed custom-element metadata. Check [ABI mismatch rejection](./compiler-ir-and-abi-boundary.md). |

For release, exercise applicable scenarios in Chromium, Firefox and WebKit.
Include request-time rendering, property seeds, form reset and restore,
validity and custom states. Verify the [private artifact boundary](../adr/ADR-0171-private-artifact-static-boundary.md)
and publication allowlist on their deployment hosts. Measure generated code and
shared helpers across each reachable [starter entry](../agent-contract.md#packed-starter-javascript-budget).
Budget changes require measurements and owner approval.

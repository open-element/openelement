# ADR-0186: ABI metadata and version range for precompiled component packages

- Status: **ACCEPTED / AMENDED**
- Date: 2026-11-29
- Authority: C6 acceptance in PR #1832. A18-04 added producer and Router integration on 2026-12-01. Packed consumer checks were consolidated on 2026-12-11.

## Decision

**D-1. Freeze the package boundary.** A consumer cannot assume a separately compiled library shares its compiler internals. ABI v1 defines how to discover, validate and call a component. [In-build generation](./ADR-0185-cross-module-function-component-recipes.md) remains private.

**D-2. Use the compiled JavaScript `./manifest` export.** The [producer](./ADR-0187-component-package-producer-entry.md) generates `componentManifest` using `@openelement/protocol/manifest`. The same module may export the custom-element `manifest` independently. The document carries `schemaVersion`, `abiVersion`, `packageName`, `packageVersion`, `runtime: { package: '@openelement/element', version }` and `components` rows of `{ module, export, entry, phases, source?, styles?, classCandidates? }`.

**D-3. Resolve by published identity.** The key is `<module>#<export>`. The compiler statically imports the declared `entry` from the published module specifier. Inferring the generated name would couple the consumer to compiler naming details.

**D-4. Freeze three synchronous phases.** Each entry is an exported `const` bound to `Object.freeze({ mount, claim, ssr, source })`. The diagnostic `source` member is a required non-empty string literal even when the optional row label is absent.

- `mount(scope, props, host)` uses the child scope supplied by the parent.
- `claim(scope, props, host, parent, start)` returns `[adoptedNodes, continuationNode]`. The callee saves and restores its cursor and activation queue. The parent advances only on success and preserves borrowed DOM on rollback.
- `ssr(props, host)` returns content HTML with per-render state. The island root owns custom-element registration, host markup, shadow templates and stylesheet delivery.

**D-5. Declare styles and class candidates in metadata.** The consumer resolves sheets in order and propagates candidates to consuming roots. Light DOM uses document links. Client-only shadow roots adopt sheets. SSR shadow delivery requires proof that the producer can emit marked styles in the declarative shadow root. Missing wiring fails with `OE_ISLAND_STYLE_SHADOW_UNWIRED`. See the [ownership inventory](../architecture/seams.md).

**D-6. Match versions exactly.** The schema and ABI each have generation 1. The installed Element version must equal `runtime.version` because compiled modules use private runtime helpers. Repack for each runtime release. Build identity is a separate check. A rejected pair costs a rebuild, while accepting an incompatible pair risks a runtime failure.

New rows, optional ignored metadata, style changes and internal implementation changes can stay in this generation. Changing required metadata needs a new schema. Changes to identity, import form, artifact shape, phases (including adding `setup`), cursor ownership, content-only SSR or runtime-pin semantics need a new ABI generation. Version ranges require separate compatibility evidence.

**D-7. Validate during the consumer build.** The host resolves the manifest and installed runtime, validates versions and rows, witnesses the compiled module statically and resolves declared styles before returning `generatedComponentModule` facts. Failure produces a coded diagnostic and stops emission.

- `COMPONENT_ABI_DIAGNOSTIC` covers invalid metadata, unsupported schema, ABI or phases, runtime mismatch and entry failures.
- `OEIR_COMPONENT_PACKAGE_ENTRY_MISSING` covers an absent declaration, a `const` initializer without a statically identifiable object or a missing declared phase.
- `OEIR_COMPONENT_PACKAGE_ENTRY_SHAPE` covers non-`const` bindings before initializer analysis, an unfrozen object, shadowed or overwritten `Object` or `Object.freeze`, extra, duplicate or dynamic keys, and invalid `source`. Phase targets must name statically identifiable immutable module-scope functions. Reassignment, mutable bindings and property lookups fail.
- The host reports `OE_PACKAGE_COMPONENT_MANIFEST_MISSING` and `OE_PACKAGE_COMPONENT_STYLES_MISSING`. The client graph rejects duplicate Element roots with `OE_CLIENT_BUILD_ELEMENT_RUNTIME_DUPLICATE_COPY` and checks browser-safe imports.

**D-8. Qualify installed packages.** Acceptance requires packed consumer evidence for successful claim and updates, disconnect and reconnect, mismatch rollback and retry, plus rejection of incompatible artifacts. It grants no publication or signing guarantee.

## Rationale and evidence (P7)

Compiled component ecosystems such as Svelte, Solid and Marko use static package resolution. Here, a build-time witness checks the exact artifact before the platform module cache shares it. The browser needs only the same three phase calls as in-build composition. SSR remains synchronous and request-local.

On 2026-11-29, `64f9a859d` established the three claim cases. The [integration run](https://github.com/open-element/openelement/actions/runs/46220262578) at `c725c9b1a` and [candidate run](https://github.com/open-element/openelement/actions/runs/46234995207/job/141258973383) at `2ef7b0b75` passed 25/25 C3 rows. On 2026-12-01, `d15fee6b3` recorded 28/28 packed checks with stock Router, including lifecycle, independent instances, styling before and after activation and declaration checks.

The `@openelement/tools-repo` tasks use distinct evidence:

- The compiler test suite exercises manifest and artifact diagnostics.
- `component-abi:consumer:check` runs the [stock tarball consumer](../../tests/fixtures/abi-package/run-stock-consumer.ts) in Chromium. `component-abi:stock-consumer:check` covers Chromium, Firefox and WebKit.
- `component-abi:matrix:check` installs [matching and mismatched package/runtime pairs](../../tests/fixtures/abi-matrix/run-matrix.ts).

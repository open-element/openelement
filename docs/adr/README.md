# Architecture decisions

The [architecture index](../architecture/README.md) links the current technical
contracts. The ADR index lists each maintained decision once; links and record
status are maintained by hand and checked by markdownlint.

`AMENDED` identifies a decision with a later amendment. A retained record that
declares itself superseded, retired or executed must carry the matching index
annotation.

- [ADR-0110-two-product-doctrine-and-package-truth.md](./ADR-0110-two-product-doctrine-and-package-truth.md)
- [ADR-0111-router-package-ownership-boundary.md](./ADR-0111-router-package-ownership-boundary.md)
- [ADR-0120-0-42-0-wc-application-loop-scope.md](./ADR-0120-0-42-0-wc-application-loop-scope.md)
- [ADR-0125-hydration-instance-purity.md](./ADR-0125-hydration-instance-purity.md)
- [ADR-0128-decouple-page-registration-from-tagname-export.md](./ADR-0128-decouple-page-registration-from-tagname-export.md)
- [ADR-0129-response-header-channel.md](./ADR-0129-response-header-channel.md)
- [ADR-0137-public-package-ownership-boundaries.md](./ADR-0137-public-package-ownership-boundaries.md)
- [ADR-0142-light-mode-in-place-activation.md](./ADR-0142-light-mode-in-place-activation.md)
- [ADR-0143-0-44-compiled-element-model-reentry.md](./ADR-0143-0-44-compiled-element-model-reentry.md) — AMENDED: hostless function composition and explicit custom-element boundaries (ADR-0173 and ADR-0174, 2026-10-31)
- [ADR-0148-compiler-semantic-core-vite-integration-boundary.md](./ADR-0148-compiler-semantic-core-vite-integration-boundary.md) — AMENDED: separate compiler IR, generated-module ABI and HTML/data contracts (ADR-0174, 2026-10-31)
- [ADR-0152-product-router-and-alpha-convergence.md](./ADR-0152-product-router-and-alpha-convergence.md) — AMENDED: Current position at top — HTML-first, WinterCG public boundary, Hono internal default engine behind the thin layer; first-party Lit renderer retired in November; Beta 1 adds application-owned SSR and hydration and optional Element/Compiler peers (2026-12-22)
- [ADR-0153-beta2-2-document-seam-and-submission-tuple.md](./ADR-0153-beta2-2-document-seam-and-submission-tuple.md)
- [ADR-0154-alpha-baseline-removals.md](./ADR-0154-alpha-baseline-removals.md)
- [ADR-0155-client-only-entry-subpath.md](./ADR-0155-client-only-entry-subpath.md) — AMENDED: retirement condition 2 discharged under the amendment's operative reading (owner-ratified; literal satisfaction not claimed) — `./client-only` retired with the generic claim executor in Alpha17 (ADR-0184, 2026-11-28); condition 1 remains unmet
- [ADR-0157-web-component-admission-tiers.md](./ADR-0157-web-component-admission-tiers.md)
- [ADR-0158-streaming-server-executor.md](./ADR-0158-streaming-server-executor.md) — AMENDED: separate browser execution from server IR while preserving streaming admission and transport constraints (2026-10-31)
- [ADR-0159-part-backfill-and-late-claim.md](./ADR-0159-part-backfill-and-late-claim.md)
- [ADR-0160-architecture-debt-repayment.md](./ADR-0160-architecture-debt-repayment.md)
- [ADR-0161-node-pnpm-consumer-surface.md](./ADR-0161-node-pnpm-consumer-surface.md)
- [ADR-0163-seam-single-ownership.md](./ADR-0163-seam-single-ownership.md)
- [ADR-0164-island-style-asset-protocol.md](./ADR-0164-island-style-asset-protocol.md)
- [ADR-0166-regions-axis-entry-subpaths.md](./ADR-0166-regions-axis-entry-subpaths.md) — AMENDED: `./no-regions` retired in alpha15 (blocks axis: `./no-blocks` / `./base`); the blocks-axis entries retired in Alpha17 under a recorded owner-ratified replacement of retirement condition 2, not literal satisfaction of it (ADR-0184, 2026-11-28)
- [ADR-0167-declared-tailwind-compilation.md](./ADR-0167-declared-tailwind-compilation.md)
- [ADR-0168-style-provider-port.md](./ADR-0168-style-provider-port.md) — AMENDED: the UnoCSS probe fixture retired in Alpha18 fixtures-reducibility S4; the packed acceptance is the `consumer:packaged-unocss` leg plus the router suites' synthesized app root (2026-12-01)
- [ADR-0169-request-time-rendering-surface.md](./ADR-0169-request-time-rendering-surface.md) — AMENDED: bounded full-await server-function seam (2026-11-09; M14 definition 2026-11-17; 2026-11-18 wording reconciliation — the change is bounded, M14 is not claimed met)
- [ADR-0170-late-host-island-activation.md](./ADR-0170-late-host-island-activation.md)
- [ADR-0171-private-artifact-static-boundary.md](./ADR-0171-private-artifact-static-boundary.md) — AMENDED: separate public browser output from private server artifacts and constrain publication with a manifest (2026-10-31)
- [ADR-0172-document-lang-resolution.md](./ADR-0172-document-lang-resolution.md)
- [ADR-0173-component-execution-and-composition.md](./ADR-0173-component-execution-and-composition.md) — AMENDED: component semantics and reusable JSX values (2026-11-03). Alpha16 removed public class and decorator authoring (#1805, recorded 2026-11-28)
- [ADR-0174-generated-code-runtime-and-compatibility.md](./ADR-0174-generated-code-runtime-and-compatibility.md) — AMENDED: generated modules and shared runtime responsibilities, including the decision to retire the serialized Part Program (2026-11-03)
- [ADR-0175-alpha16a-m07-decisions-and-current-view.md](./ADR-0175-alpha16a-m07-decisions-and-current-view.md)
- [ADR-0176-alpha16-plan-amendments-registry.md](./ADR-0176-alpha16-plan-amendments-registry.md)
- [ADR-0177-internal-artifact-resolution-subpaths.md](./ADR-0177-internal-artifact-resolution-subpaths.md) — AMENDED: the third `/internal/*` subpath `./internal/compiled/leaf-runtime` is named (2026-11-20), and the one written retirement condition now reads across the two surviving internal subpaths with this record as the single owner (`./internal/compiled/runtime` retired with its target module, ADR-0184, 2026-11-28)
- [ADR-0178-release-line-qualification-anchor.md](./ADR-0178-release-line-qualification-anchor.md) — SUPERSEDED: the published-consumer qualification tooling and release-line consumer matrix were retired by the Beta1 tools reduction (2026-12-22)
- [ADR-0179-unix-philosophy-absorption.md](./ADR-0179-unix-philosophy-absorption.md)
- [ADR-0180-function-component-lifecycle-intrinsics.md](./ADR-0180-function-component-lifecycle-intrinsics.md)
- [ADR-0181-generated-element-ssr-and-retention.md](./ADR-0181-generated-element-ssr-and-retention.md)
- [ADR-0183-one-reactive-contract.md](./ADR-0183-one-reactive-contract.md)
- [ADR-0184-alpha17-emitted-runtime-entry-retirement.md](./ADR-0184-alpha17-emitted-runtime-entry-retirement.md)
- [ADR-0185-cross-module-function-component-recipes.md](./ADR-0185-cross-module-function-component-recipes.md)
- [ADR-0186-component-abi-metadata-and-version-range.md](./ADR-0186-component-abi-metadata-and-version-range.md) — AMENDED: stock Router package discovery and validation (2026-12-01). Packed checks share the stock consumer for lifecycle, styles and types (2026-12-11)
- [ADR-0187-component-package-producer-entry.md](./ADR-0187-component-package-producer-entry.md) — AMENDED: the package producer stages validated artifacts for stock Router discovery and consumption (2026-12-01)
- [ADR-0188-navigation-api-browser-floor.md](./ADR-0188-navigation-api-browser-floor.md)
- [ADR-0189-file-size-ceiling.md](./ADR-0189-file-size-ceiling.md) — RETIRED by ADR-0200
- [ADR-0190-generated-component-capabilities.md](./ADR-0190-generated-component-capabilities.md) — AMENDED: consolidated owner-approved package islands, experience-edition capabilities, JSON property seeds, and fallback and recovery
- [ADR-0191-package-manifest-conditions.md](./ADR-0191-package-manifest-conditions.md)
- [ADR-0192-design-review.md](./ADR-0192-design-review.md)
- [ADR-0193-hono-peer.md](./ADR-0193-hono-peer.md) — SUPERSEDED: Hono is a regular Router dependency and the internal default HTTP engine behind the thin WinterCG boundary; the optional Hono peer is retired (ADR-0152, ADR-0202, ADR-0203, 2026-12-22)
- [ADR-0194-oros.md](./ADR-0194-oros.md)
- [ADR-0195-ui-constructors.md](./ADR-0195-ui-constructors.md)
- [ADR-0196-installed-manual.md](./ADR-0196-installed-manual.md)
- [ADR-0197-scoped-owners.md](./ADR-0197-scoped-owners.md)
- [ADR-0199-published-minimums.md](./ADR-0199-published-minimums.md)
- [ADR-0198-static-finalizer.md](./ADR-0198-static-finalizer.md)
- [ADR-0200-module-boundaries.md](./ADR-0200-module-boundaries.md)
- [ADR-0201-form-state.md](./ADR-0201-form-state.md) — AMENDED: reflecting `name` on form-associated controls and stylesheet-owned `color-scheme` (2026-12-22)
- [ADR-0202-beta1-http-entry-and-shared-protocol.md](./ADR-0202-beta1-http-entry-and-shared-protocol.md)
- [ADR-0203-beta1-optional-framework-peers-and-vite-floor.md](./ADR-0203-beta1-optional-framework-peers-and-vite-floor.md)
- [ADR-0204-beta1-lean-release-and-qualification-trust.md](./ADR-0204-beta1-lean-release-and-qualification-trust.md)

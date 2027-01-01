# Architecture decisions

The [architecture index](../architecture/README.md) links the current technical
contracts. The ADR index lists each active decision once; links and record
status are maintained by hand and checked by markdownlint. Long text below is
intentionally omitted so the index stays a compact map of decisions in force.

Per P5, retired or superseded ADRs are preserved in Git history rather than
kept as parallel documentation. Only decisions that still govern the current
Beta 3 tree remain listed here.

`AMENDED` identifies a decision with a later amendment that remains in force.

- [ADR-0148-compiler-semantic-core-vite-integration-boundary.md](./ADR-0148-compiler-semantic-core-vite-integration-boundary.md) — AMENDED: separate compiler IR, generated-module ABI and HTML/data contracts (ADR-0174)
- [ADR-0152-product-router-and-alpha-convergence.md](./ADR-0152-product-router-and-alpha-convergence.md) — AMENDED: current position is HTML-first, WinterCG public boundary, Hono internal default engine behind the thin layer, and Beta 3 three-package topology per ADR-0205
- [ADR-0157-web-component-admission-tiers.md](./ADR-0157-web-component-admission-tiers.md)
- [ADR-0161-node-pnpm-consumer-surface.md](./ADR-0161-node-pnpm-consumer-surface.md) — AMENDED: consumer floor is Node 22.12 per ADR-0205; Router CLI uses the `isMainModule` fallback
- [ADR-0163-seam-single-ownership.md](./ADR-0163-seam-single-ownership.md) — PARTIALLY SUPERSEDED (Beta 3 CP0): seams registry frozen, ownership now in the capability migration table; the single-owner principle remains in force
- [ADR-0164-island-style-asset-protocol.md](./ADR-0164-island-style-asset-protocol.md)
- [ADR-0169-request-time-rendering-surface.md](./ADR-0169-request-time-rendering-surface.md) — AMENDED: bounded full-await server-function seam
- [ADR-0171-private-artifact-static-boundary.md](./ADR-0171-private-artifact-static-boundary.md) — AMENDED: separate public browser output from private server artifacts and constrain publication with a manifest
- [ADR-0172-document-lang-resolution.md](./ADR-0172-document-lang-resolution.md)
- [ADR-0173-component-execution-and-composition.md](./ADR-0173-component-execution-and-composition.md) — AMENDED: component semantics and reusable JSX values; Alpha16 removed public class and decorator authoring
- [ADR-0174-generated-code-runtime-and-compatibility.md](./ADR-0174-generated-code-runtime-and-compatibility.md) — AMENDED: generated modules and shared runtime responsibilities, including retirement of the serialized Part Program
- [ADR-0177-internal-artifact-resolution-subpaths.md](./ADR-0177-internal-artifact-resolution-subpaths.md) — AMENDED: surviving internal subpaths and their single owner; `./internal/*` ABI shapes are tracked in `docs/release/internal-abi-snapshot.json`
- [ADR-0180-function-component-lifecycle-intrinsics.md](./ADR-0180-function-component-lifecycle-intrinsics.md)
- [ADR-0181-generated-element-ssr-and-retention.md](./ADR-0181-generated-element-ssr-and-retention.md)
- [ADR-0183-one-reactive-contract.md](./ADR-0183-one-reactive-contract.md) — AMENDED: field-level props invalidation
- [ADR-0185-cross-module-function-component-recipes.md](./ADR-0185-cross-module-function-component-recipes.md) — AMENDED: composition extended across modules
- [ADR-0186-component-abi-metadata-and-version-range.md](./ADR-0186-component-abi-metadata-and-version-range.md) — AMENDED: stock Router package discovery and validation, and shared packed checks
- [ADR-0187-component-package-producer-entry.md](./ADR-0187-component-package-producer-entry.md) — AMENDED: the package producer stages validated artifacts for stock Router discovery and consumption
- [ADR-0188-navigation-api-browser-floor.md](./ADR-0188-navigation-api-browser-floor.md)
- [ADR-0190-generated-component-capabilities.md](./ADR-0190-generated-component-capabilities.md) — AMENDED: package islands, experience-edition capabilities, JSON property seeds, fallback and recovery, and measured site JS ledger
- [ADR-0196-installed-manual.md](./ADR-0196-installed-manual.md)
- [ADR-0200-module-boundaries.md](./ADR-0200-module-boundaries.md)
- [ADR-0201-form-state.md](./ADR-0201-form-state.md) — AMENDED: reflecting `name` on form-associated controls and stylesheet-owned `color-scheme`
- [ADR-0205-beta3-three-package-topology.md](./ADR-0205-beta3-three-package-topology.md)
- [ADR-0206-beta3-csrf-trust-boundary.md](./ADR-0206-beta3-csrf-trust-boundary.md)
- [ADR-0207-beta4-authoring-contract.md](./ADR-0207-beta4-authoring-contract.md)

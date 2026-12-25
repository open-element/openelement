---
status: active
topic: Beta2 scope and acceptance
summary: Beta2 stabilization plan: leaner Router installs, reactive-snapshot diagnostics, stricter checks, and 1.0 contract freeze preparation.
---

# Beta2 scope and acceptance

Beta2 does not change the product model or the HTML-first progressive
enhancement architecture established in [Beta1](./beta1-plan.md). Its goal is
to close the remaining pre-RC gaps: slim down `@openelement/router`'s installed
dependency tree, eliminate silent authoring traps, tighten repository checks,
and finish the evidence required for `B1-03` contract freeze.

## Work items

| ID | Scope | Status |
| --- | --- | --- |
| B2-01 | Move TypeScript compiler API ownership out of `@openelement/router` into `@openelement/compiler/internal/typescript`; remove `typescript` from packed Router installs. | Implemented in workspace (`packages/router/__tests__/typescript-owner.test.ts`). |
| B2-02 | Move `postcss` and `postcss-value-parser` ownership out of `@openelement/router` into `@openelement/compiler/internal/postcss`; remove both from packed Router installs. | Implemented in workspace (`packages/router/__tests__/postcss-owner.test.ts`). |
| B2-03 | Emit compile-time warning `OEC9045` when an ordinary setup local captures a reactive `props`, `signal` or `computed` value and is read in a tracked JSX or `computed` slot, while excluding reactive store factories (`opaqueMember`), setup seeds and handlers. Forward warnings to Vite `this.warn`, the `openelement.diagnostics/1` envelope (`severity: "warning"`, `ok: true`) and `/errors`. | Implemented in workspace (`packages/compiler/__tests__/semantic-ir/reactive-snapshot-warning.test.ts`). |
| B2-04 | Include all workspace fixture and e2e packages in root `typecheck`; promote `examples/quote` to an automated production-build and form-action gate (`packages/router/__tests__/quote-example.test.ts`, bringing examples to 2 gated / 5 manual); remove the retired `"part-program"` keyword from `@openelement/compiler`. | Implemented in workspace. |
| B2-05 | Resolve SSR composing shadow island style admission (`shim-inventory.md` #24, `OE_ISLAND_STYLE_SHADOW_UNWIRED`), decide the `1.x` precompiled component-package ABI range policy, and audit `@openelement/protocol/part-program` before freezing the public interface snapshot (`B1-03`). | Open. |
| B2-06 | Complete hosted qualification (`Speculation-Rules` headers, proxied streaming SSR/islands, `FULL-01` Workers + Supabase, `FULL-02` CloudBase, sustained streaming/ISR memory) and run an external `1.0.0-beta.1` → `1.0.0-beta.2` upgrade/rollback rehearsal. | Open. |

## Design-principle tradeoffs (P1–P8)

- **B2-01 & B2-02 (P3, P5, P8).** Route Mode, `@openelement/router/http`,
  `@openelement/router/document` and `@openelement/router/vite/http` never
  load the Native `/vite` plugins. Moving `typescript`, `postcss` and
  `postcss-value-parser` behind `@openelement/compiler/internal/*` removes all
  three build-time parser dependencies from packed Router installs without
  forcing Native application authors to declare internal CSS/AST parsers as
  direct peers. Both seams are registered in [seams.md](./seams.md) with
  consumer-form tests and retire when Router's Native plugins no longer parse
  TS/CSS directly.
- **B2-03 (P2, P6).** `OEC9045` is paid entirely at compile time with zero
  runtime bytes and projects through the existing `openelement.diagnostics/1`
  envelope (`ProjectableCompilerDiagnostic.severity` defaults to `'error'`, so
  existing producers stay unchanged).

## Exit criteria to RC1

1. `B2-01` through `B2-06` are verified on a clean candidate SHA with full
   qualification (`9/9` jobs green).
2. `B1-03` public API boundaries are reviewed and frozen in
   [public-interface-snapshot.json](../release/public-interface-snapshot.json).
3. An independent project built from published `1.0.0-beta.1` tarballs upgrades
   cleanly to `1.0.0-beta.2` and rolls back without data or behavior loss.

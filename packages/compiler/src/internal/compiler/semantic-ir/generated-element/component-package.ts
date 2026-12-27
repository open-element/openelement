/**
 * ADR-0186 (PR3 C2) — the consumer-side validator for a package's
 * `componentManifest`.
 *
 * A package that ships precompiled recipe modules declares them on its existing
 * `./manifest` channel as one additional named export (`componentManifest`,
 * `@openelement/protocol/manifest` types + frozen constants). Before a consuming
 * build may emit the one static import that composes a declared component it
 * must prove, from facts the PACKAGE ITSELF SHIPPED, that:
 *
 * - the document is a v1 document (`schemaVersion` exact set membership);
 * - the compiled bytes were built for this consumer's entry/phase contract
 *   (`abiVersion` exact equality, `phases` exactly `mount/claim/ssr`);
 * - the bytes bind a runtime compatible with this build (`runtime.package`
 *   identity exact equality and `input.runtimeVersion` inside the
 *   `runtimeVersionRange(runtime.version)` compatibility range — prerelease
 *   ranges include later prereleases on the same beta line, spec 05);
 * - the declared identity resolves to a row of THIS module and the declared
 *   `entry` is statically present in the resolved compiled module as the frozen
 *   ABI v1 entry: an exported `const` bound to the intrinsic
 *   `Object.freeze({ ... })` whose members are exactly the declared phases plus
 *   the `source` label, each phase naming an immutable statically declared
 *   function value, and with no module text that could shadow `Object` or
 *   reassign the wrapper or a phase target (the artifact witness).
 *
 * The checks are deliberately build-time and host-driven: this module never
 * reads the filesystem, never imports the package and never guesses a module —
 * the host resolves the package, reads the manifest value, reads the resolved
 * module's static text and passes them here (ADR-0186 §2.3). Style FILES are
 * host I/O too (`OE_PACKAGE_COMPONENT_STYLES_MISSING`); this module only
 * validates the declared style SPECIFIER shape.
 *
 * Failure is one `CompiledElementError` carrying the coded diagnostics below —
 * the same fail-closed shape every compiler lane uses, so a host reports it
 * with the existing diagnostic projection and the build stops before any import
 * row exists. There is no fallback: a mismatch never recompiles the package and
 * never falls through to the bundler's "missing export".
 *
 * The validator is split by stage (Alpha18 wave 5) — `component-package-contract.ts`
 * (diagnostics/constants/inputs/helpers), `component-package-manifest.ts` (the
 * document reader) and `component-package-witness.ts` (the artifact witness) —
 * and this entry keeps the one-call orchestration, re-rexporting the same
 * surface consumers have always imported.
 */

import type { ComponentManifestComponent } from '@openelement/protocol/manifest';
import { type ComponentPackageValidationInput } from './component-package-contract.ts';
import { componentManifestRows, readComponentManifest } from './component-package-manifest.ts';
import { witnessComponentEntry } from './component-package-witness.ts';

/**
 * The host's one-call validation: read the manifest
 * against the installed package and this build's runtime, select the rows for
 * the resolved module and witness every declared entry in the resolved module's
 * static text. Returns the declared rows (empty when the manifest declares
 * nothing for this module); throws one coded diagnostic otherwise.
 */
export function validateComponentPackage(
  input: ComponentPackageValidationInput,
): readonly ComponentManifestComponent[] {
  const manifest = readComponentManifest(input.manifest, input);
  const rows = componentManifestRows(manifest, input.moduleSpecifier);
  for (const row of rows) witnessComponentEntry(input.moduleText, input.moduleSpecifier, row);
  return rows;
}

export {
  COMPONENT_ABI_DIAGNOSTIC,
  type ComponentAbiDiagnosticCode,
  type ComponentPackageFacts,
  type ComponentPackageValidationInput,
} from './component-package-contract.ts';
export {
  componentManifestRows,
  readComponentManifest,
  runtimeVersionRange,
  satisfiesVersionRange,
} from './component-package-manifest.ts';
export { witnessComponentEntry } from './component-package-witness.ts';

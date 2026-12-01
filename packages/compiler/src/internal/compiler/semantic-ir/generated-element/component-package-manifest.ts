/**
 * The consumer-side reader for a package's `componentManifest`: document shape,
 * schema/ABI generation, runtime pin, row shape, phase set, package identity
 * and row uniqueness, plus the per-module row selection.
 *
 * Split out of `component-package.ts` (Alpha18 wave 5) as a verbatim move; the
 * entry re-exports this module's surface unchanged.
 */

import {
  COMPONENT_ABI_VERSION,
  COMPONENT_MANIFEST_SCHEMA_VERSION,
  type ComponentManifest,
  type ComponentManifestComponent,
} from '@openelement/protocol/manifest';
import {
  COMPONENT_ABI_DIAGNOSTIC,
  MANIFEST_LABEL,
  RUNTIME_PACKAGE,
  V1_PHASES,
  type ComponentPackageFacts,
  context,
  fail,
  invalid,
  isNonEmptyString,
  isRecord,
  runtimeLabel,
} from './component-package-contract.ts';

/**
 * Is this specifier a declared style the package can own: `./…` relative to the
 * package root, a `.css` file, and never escaping the package.
 */
function isPackageRelativeCssStyle(specifier: string): boolean {
  return (
    specifier.startsWith('./') &&
    specifier.endsWith('.css') &&
    !specifier.split('/').includes('..') &&
    !specifier.includes('\\')
  );
}

/**
 * Read one row: every required field present and structurally valid, every
 * optional field (when present) a valid declaration. Phase MEMBERSHIP is checked
 * separately because an unknown phase is `PHASE_UNSUPPORTED`, not a malformed
 * document.
 */
function readComponentRow(
  value: unknown,
  index: number,
  input: ComponentPackageFacts,
): ComponentManifestComponent {
  const at = `components[${index}]`;
  if (!isRecord(value)) invalid(`${at} is not an object`, input);
  if (!isNonEmptyString(value.module)) invalid(`${at}.module is not a non-empty string`, input);
  if (!isNonEmptyString(value.export)) invalid(`${at}.export is not a non-empty string`, input);
  if (!isNonEmptyString(value.entry)) invalid(`${at}.entry is not a non-empty string`, input);
  if (!Array.isArray(value.phases) || value.phases.length === 0) {
    invalid(`${at}.phases is not a non-empty array`, input);
  }
  const phases: unknown[] = value.phases;
  for (const phase of phases) {
    if (!isNonEmptyString(phase)) invalid(`${at}.phases contains a non-string member`, input);
  }
  if (value.source !== undefined && !isNonEmptyString(value.source)) {
    invalid(`${at}.source is present but not a non-empty string`, input);
  }
  if (value.styles !== undefined) {
    if (!Array.isArray(value.styles) || !value.styles.every((style) => typeof style === 'string')) {
      invalid(`${at}.styles is present but not a string array`, input);
    }
    for (const style of value.styles as string[]) {
      if (!isPackageRelativeCssStyle(style)) {
        invalid(
          `${at}.styles entry ${JSON.stringify(style)} is not a package-relative "./…" ".css" specifier`,
          input,
        );
      }
    }
  }
  if (value.classCandidates !== undefined) {
    if (
      !Array.isArray(value.classCandidates) ||
      !value.classCandidates.every((candidate) => typeof candidate === 'string')
    ) {
      invalid(`${at}.classCandidates is present but not a string array`, input);
    }
  }
  return value as unknown as ComponentManifestComponent;
}

/**
 * Read and validate a `componentManifest` value against the installed package
 * and the runtime this build resolves. Returns the typed v1 document; throws one
 * coded {@link CompiledElementError} otherwise.
 *
 * Ordered fail-closed checks (first failure wins): document shape →
 * `schemaVersion` generation → `abiVersion` generation → runtime pin → component
 * row shape → ABI v1 phase set → package identity agreement → row uniqueness.
 */
export function readComponentManifest(
  value: unknown,
  input: ComponentPackageFacts,
): ComponentManifest {
  if (!isRecord(value)) invalid('componentManifest is not an object', input);
  const schemaVersion = value.schemaVersion;
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion)) {
    invalid('componentManifest.schemaVersion is not an integer', input);
  }
  if (schemaVersion !== COMPONENT_MANIFEST_SCHEMA_VERSION) {
    fail(
      COMPONENT_ABI_DIAGNOSTIC.SCHEMA_UNSUPPORTED,
      `componentManifest schemaVersion ${String(schemaVersion)} is not supported ` +
        `(expected exactly ${COMPONENT_MANIFEST_SCHEMA_VERSION}; ${context(input)}). ` +
        'Rebuild the package with a matching @openelement/compiler, or install a consumer that supports it.',
      MANIFEST_LABEL,
    );
  }
  const abiVersion = value.abiVersion;
  if (typeof abiVersion !== 'number' || !Number.isInteger(abiVersion)) {
    invalid('componentManifest.abiVersion is not an integer', input);
  }
  if (abiVersion !== COMPONENT_ABI_VERSION) {
    fail(
      COMPONENT_ABI_DIAGNOSTIC.ABI_UNSUPPORTED,
      `componentManifest abiVersion ${String(abiVersion)} is not supported ` +
        `(expected exactly ${COMPONENT_ABI_VERSION}; ${context(input)}). ` +
        'The compiled entry contract changed: rebuild the package against this @openelement/element generation.',
      MANIFEST_LABEL,
    );
  }
  if (!isNonEmptyString(value.packageName) || !isNonEmptyString(value.packageVersion)) {
    invalid('componentManifest.packageName/packageVersion is not a non-empty string', input);
  }
  const runtime = value.runtime;
  if (
    !isRecord(runtime) ||
    !isNonEmptyString(runtime.package) ||
    !isNonEmptyString(runtime.version)
  ) {
    invalid('componentManifest.runtime is not { package: string, version: string }', input);
  }
  if (runtime.package !== RUNTIME_PACKAGE) {
    fail(
      COMPONENT_ABI_DIAGNOSTIC.RUNTIME_MISMATCH,
      `componentManifest runtime.package is "${runtime.package}" but this build compiles against ` +
        `"${RUNTIME_PACKAGE}" (${context(input)}, consumer runtime ${runtimeLabel(input)}). ` +
        'Rebuild the package against @openelement/element.',
      MANIFEST_LABEL,
    );
  }
  if (runtime.version !== input.runtimeVersion) {
    fail(
      COMPONENT_ABI_DIAGNOSTIC.RUNTIME_MISMATCH,
      `componentManifest runtime.version is "${runtime.version}" but this build resolves ` +
        `${runtimeLabel(input)} (${context(input)}). Install the matching @openelement/element ` +
        'or rebuild the package against the version this application resolves.',
      MANIFEST_LABEL,
    );
  }
  const components = value.components;
  if (!Array.isArray(components) || components.length === 0) {
    invalid('componentManifest.components is not a non-empty array', input);
  }
  const seen = new Set<string>();
  for (let index = 0; index < components.length; index += 1) {
    const row = readComponentRow(components[index], index, input);
    const identity = `${row.module}#${row.export}`;
    if (seen.has(identity)) {
      invalid(`componentManifest declares duplicate component "${identity}"`, input);
    }
    seen.add(identity);
    if (!samePhases(row.phases)) {
      fail(
        COMPONENT_ABI_DIAGNOSTIC.PHASE_UNSUPPORTED,
        `component "${identity}" declares phases ${JSON.stringify(row.phases)} but ABI v1 ` +
          `requires exactly ${JSON.stringify(V1_PHASES)} (${context(input, row.module)}). ` +
          'Rebuild the package against this ABI generation.',
        MANIFEST_LABEL,
      );
    }
  }
  if (value.packageName !== input.packageName) {
    invalid(
      `componentManifest.packageName is "${value.packageName}" but the installed package is ` +
        `"${input.packageName}"`,
      input,
    );
  }
  if (value.packageVersion !== input.packageVersion) {
    invalid(
      `componentManifest.packageVersion is "${value.packageVersion}" but the installed package ` +
        `version is "${input.packageVersion}" — a stale manifest was shipped`,
      input,
    );
  }
  return value as unknown as ComponentManifest;
}

function samePhases(phases: readonly string[]): boolean {
  return (
    phases.length === V1_PHASES.length && phases.every((phase, index) => phase === V1_PHASES[index])
  );
}

/**
 * The document's rows for one published module specifier, in declared order.
 * Empty means the manifest does not declare this module; the host answers the
 * compiler's resolver with no fact, and the lane's existing
 * `OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_UNRESOLVED` refusal applies.
 */
export function componentManifestRows(
  manifest: ComponentManifest,
  moduleSpecifier: string,
): readonly ComponentManifestComponent[] {
  return manifest.components.filter((row) => row.module === moduleSpecifier);
}

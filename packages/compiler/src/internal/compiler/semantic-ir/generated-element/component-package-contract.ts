/**
 * The ADR-0186 component-package contract: the coded diagnostics, the v1
 * schema/abi/runtime constants, the validation inputs and the shared failure
 * helpers.
 *
 * Split out of `component-package.ts` (Alpha18 wave 5) as a verbatim move; the
 * entry re-exports this module's surface unchanged.
 */

import type { ComponentManifestPhase } from '@openelement/protocol/manifest';
import { CompiledElementError } from '../../semantic-core/compiler-diagnostics.ts';

/**
 * The compiler-owned component-package diagnostics. Matched by
 * token; messages may improve within the schema/ABI generation.
 */
export const COMPONENT_ABI_DIAGNOSTIC = {
  /** A required field/form is missing or malformed, a row duplicates another, or the document disagrees with the installed package.json. */
  MANIFEST_INVALID: 'OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID',
  /** `schemaVersion` is not a generation this consumer can read. */
  SCHEMA_UNSUPPORTED: 'OEIR_COMPONENT_PACKAGE_SCHEMA_UNSUPPORTED',
  /** `abiVersion` names a different entry/phase contract generation. */
  ABI_UNSUPPORTED: 'OEIR_COMPONENT_PACKAGE_ABI_UNSUPPORTED',
  /** `runtime.package` does not equal `@openelement/element`, or the consumer's `runtimeVersion` is outside `runtimeVersionRange(runtime.version)`. */
  RUNTIME_MISMATCH: 'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH',
  /** `phases` is not exactly the ABI v1 phase set. */
  PHASE_UNSUPPORTED: 'OEIR_COMPONENT_PACKAGE_PHASE_UNSUPPORTED',
  /** The declared `entry` is not statically present in the compiled module (or misses a declared phase member). */
  ENTRY_MISSING: 'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
  /** The declared `entry` is present but not the frozen ABI v1 shape: wrapper, binding kind, member set, callable phase targets, or module text that could replace the wrapper's `Object.freeze` or reassign a phase target. */
  ENTRY_SHAPE: 'OEIR_COMPONENT_PACKAGE_ENTRY_SHAPE',
} as const;

/** One token of {@link COMPONENT_ABI_DIAGNOSTIC}. */
export type ComponentAbiDiagnosticCode =
  (typeof COMPONENT_ABI_DIAGNOSTIC)[keyof typeof COMPONENT_ABI_DIAGNOSTIC];

/** The exact phase members ABI v1 freezes, in the declared order. */
export const V1_PHASES: readonly ComponentManifestPhase[] = ['mount', 'claim', 'ssr'];

/** The one member ABI v1 freezes beside the phases: the entry's diagnostic `source` label. */
export const V1_ENTRY_SOURCE_MEMBER = 'source';

/** The one runtime package compiled recipe bytes import. */
export const RUNTIME_PACKAGE = '@openelement/element';

/** The `file` a document/version diagnostic names: the manifest is not one authored file. */
export const MANIFEST_LABEL = 'componentManifest';

/**
 * The facts the consumer host resolved from disk: the installed package
 * identity, the runtime version the emitted leaf-runtime import will resolve to,
 * and that runtime root (message context for a mismatch).
 */
export interface ComponentPackageFacts {
  /** The installed `package.json` `name` the document must agree with. */
  readonly packageName: string;
  /** The installed `package.json` `version` the document must agree with. */
  readonly packageVersion: string;
  /** The `@openelement/element` version this consumer build resolves; must satisfy `runtimeVersionRange(manifest.runtime.version)`. */
  readonly runtimeVersion: string;
  /** The resolved runtime package root, for the mismatch message; omitted means unknown. */
  readonly runtimeRoot?: string;
}

/** One validation call: the document value plus the resolved compiled module's static text. */
export interface ComponentPackageValidationInput extends ComponentPackageFacts {
  /** The parsed value of the package's `componentManifest` export (untrusted). */
  readonly manifest: unknown;
  /**
   * The PUBLISHED module specifier the authored import resolved to (the row's
   * `module`), e.g. `@acme/leaf-kit/leaf`.
   */
  readonly moduleSpecifier: string;
  /** The resolved compiled module's static text (the artifact witness target). */
  readonly moduleText: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function fail(code: string, message: string, file: string): never {
  throw new CompiledElementError([
    { code, message, file, line: 1, character: 1, start: 0, end: 0 },
  ]);
}

/** `name@version` + module context every message repeats. */
export function context(input: ComponentPackageFacts, moduleSpecifier?: string): string {
  const packageLabel = `${input.packageName}@${input.packageVersion}`;
  return moduleSpecifier === undefined
    ? `package ${packageLabel}`
    : `package ${packageLabel}, module "${moduleSpecifier}"`;
}

export function invalid(message: string, input: ComponentPackageFacts): never {
  fail(
    COMPONENT_ABI_DIAGNOSTIC.MANIFEST_INVALID,
    `${message} (${context(input)}). Fix the package's componentManifest generation; ` +
      'a component package must be repacked, not patched at the consumer.',
    MANIFEST_LABEL,
  );
}

export function runtimeLabel(input: ComponentPackageFacts): string {
  const root = input.runtimeRoot === undefined ? '' : ` resolved at ${input.runtimeRoot}`;
  return `@openelement/element@${input.runtimeVersion}${root}`;
}

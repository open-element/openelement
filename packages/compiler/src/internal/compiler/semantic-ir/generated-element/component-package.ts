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
 * - the bytes bind the runtime this build resolves (`runtime.package` identity
 *   and `runtime.version` exact equality);
 * - the declared identity resolves to a row of THIS module and the declared
 *   `entry` is statically present in the resolved compiled module, exposing
 *   every declared phase member (the artifact witness).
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
 */

import ts from 'typescript';
import {
  COMPONENT_ABI_VERSION,
  COMPONENT_MANIFEST_SCHEMA_VERSION,
  type ComponentManifest,
  type ComponentManifestComponent,
  type ComponentManifestPhase,
} from '@openelement/protocol/manifest';
import { CompiledElementError } from '../../semantic-core/compiler-diagnostics.ts';

/**
 * The compiler-owned component-package diagnostics (ADR-0186 §3.5). Matched by
 * token; messages may improve within the schema/ABI generation.
 */
export const COMPONENT_ABI_DIAGNOSTIC = {
  /** A required field/form is missing or malformed, a row duplicates another, or the document disagrees with the installed package.json. */
  MANIFEST_INVALID: 'OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID',
  /** `schemaVersion` is not a generation this consumer can read. */
  SCHEMA_UNSUPPORTED: 'OEIR_COMPONENT_PACKAGE_SCHEMA_UNSUPPORTED',
  /** `abiVersion` names a different entry/phase contract generation. */
  ABI_UNSUPPORTED: 'OEIR_COMPONENT_PACKAGE_ABI_UNSUPPORTED',
  /** `runtime.package`/`runtime.version` do not match the runtime this build resolves. */
  RUNTIME_MISMATCH: 'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH',
  /** `phases` is not exactly the ABI v1 phase set. */
  PHASE_UNSUPPORTED: 'OEIR_COMPONENT_PACKAGE_PHASE_UNSUPPORTED',
  /** The declared `entry` is not statically present in the compiled module (or misses a declared phase member). */
  ENTRY_MISSING: 'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
} as const;

/** One token of {@link COMPONENT_ABI_DIAGNOSTIC}. */
export type ComponentAbiDiagnosticCode =
  (typeof COMPONENT_ABI_DIAGNOSTIC)[keyof typeof COMPONENT_ABI_DIAGNOSTIC];

/** The exact phase members ABI v1 freezes, in the declared order. */
const V1_PHASES: readonly ComponentManifestPhase[] = ['mount', 'claim', 'ssr'];

/** The one runtime package compiled recipe bytes import. */
const RUNTIME_PACKAGE = '@openelement/element';

/** The `file` a document/version diagnostic names: the manifest is not one authored file. */
const MANIFEST_LABEL = 'componentManifest';

/**
 * The facts the consumer host resolved from disk: the installed package
 * identity, the runtime version the emitted leaf-runtime import will resolve to,
 * and that runtime root (message context for a mismatch, ADR-0186 F7).
 */
export interface ComponentPackageFacts {
  /** The installed `package.json` `name` the document must agree with. */
  readonly packageName: string;
  /** The installed `package.json` `version` the document must agree with. */
  readonly packageVersion: string;
  /** The `@openelement/element` version this consumer build resolves. */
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function fail(code: string, message: string, file: string): never {
  throw new CompiledElementError([
    { code, message, file, line: 1, character: 1, start: 0, end: 0 },
  ]);
}

/** `name@version` + module context every message repeats (ADR-0186 F7). */
function context(input: ComponentPackageFacts, moduleSpecifier?: string): string {
  const packageLabel = `${input.packageName}@${input.packageVersion}`;
  return moduleSpecifier === undefined
    ? `package ${packageLabel}`
    : `package ${packageLabel}, module "${moduleSpecifier}"`;
}

function invalid(message: string, input: ComponentPackageFacts): never {
  fail(
    COMPONENT_ABI_DIAGNOSTIC.MANIFEST_INVALID,
    `${message} (${context(input)}). Fix the package's componentManifest generation; ` +
      'a component package must be repacked, not patched at the consumer.',
    MANIFEST_LABEL,
  );
}

function runtimeLabel(input: ComponentPackageFacts): string {
  const root = input.runtimeRoot === undefined ? '' : ` resolved at ${input.runtimeRoot}`;
  return `@openelement/element@${input.runtimeVersion}${root}`;
}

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

/** The object literal an entry may be declared with (optionally wrapped in `Object.freeze(...)`). */
function frozenObjectLiteral(
  initializer: ts.Expression | undefined,
): ts.ObjectLiteralExpression | null {
  if (initializer === undefined) return null;
  if (ts.isObjectLiteralExpression(initializer)) return initializer;
  if (
    ts.isCallExpression(initializer) &&
    ts.isPropertyAccessExpression(initializer.expression) &&
    ts.isIdentifier(initializer.expression.expression) &&
    initializer.expression.expression.text === 'Object' &&
    initializer.expression.name.text === 'freeze' &&
    initializer.arguments.length === 1
  ) {
    const [argument] = initializer.arguments;
    return argument !== undefined && ts.isObjectLiteralExpression(argument) ? argument : null;
  }
  return null;
}

function propertyName(node: ts.ObjectLiteralElementLike): string | null {
  if (!ts.isPropertyAssignment(node) && !ts.isMethodDeclaration(node)) return null;
  const name = node.name;
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return null;
}

/**
 * The artifact witness (ADR-0186 F3): the declared `entry` must be statically
 * present in the resolved compiled module's static text as an exported binding
 * whose object literal exposes every declared phase member. This proves
 * presence and shape, not behavior — it turns a mismatch into a coded,
 * authored-package diagnostic before any import row is emitted, instead of a
 * bundler "missing export" far from the cause.
 */
export function witnessComponentEntry(
  moduleText: string,
  moduleSpecifier: string,
  row: ComponentManifestComponent,
): void {
  const file = moduleSpecifier;
  const identity = `${row.module}#${row.export}`;
  const sourceFile = ts.createSourceFile(file, moduleText, ts.ScriptTarget.Latest, true);
  let found = false;
  let members: Set<string> | null = null;
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const exported = statement.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    );
    if (exported !== true) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== row.entry) continue;
      found = true;
      const literal = frozenObjectLiteral(declaration.initializer);
      if (literal === null) continue;
      members = new Set<string>();
      for (const property of literal.properties) {
        const name = propertyName(property);
        if (name !== null) members.add(name);
      }
    }
  }
  if (!found) {
    fail(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_MISSING,
      `component "${identity}" declares entry "${row.entry}" but the resolved module ` +
        `"${moduleSpecifier}" does not statically export it. The manifest and the shipped ` +
        'artifact disagree: rebuild the package from its compiled module.',
      file,
    );
  }
  if (members === null) {
    fail(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_MISSING,
      `component "${identity}" entry "${row.entry}" in module "${moduleSpecifier}" is not an ` +
        'object literal, so the declared phase members cannot be witnessed. Rebuild the package ' +
        'with the recipe lane that emits the frozen entry.',
      file,
    );
  }
  const missing = row.phases.filter((phase) => !members.has(phase));
  if (missing.length > 0) {
    fail(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_MISSING,
      `component "${identity}" declares phases ${JSON.stringify(row.phases)} but entry ` +
        `"${row.entry}" in module "${moduleSpecifier}" does not expose ` +
        `${JSON.stringify(missing)}. Rebuild the package; the shipped entry shape does not ` +
        'match the declared metadata.',
      file,
    );
  }
}

/**
 * The host's one-call validation (ADR-0186 §2.3 steps 2-5): read the manifest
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

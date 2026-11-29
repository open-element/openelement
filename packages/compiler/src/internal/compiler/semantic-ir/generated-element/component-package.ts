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
  /** The declared `entry` is present but not the frozen ABI v1 shape: wrapper, binding kind, member set, callable phase targets, or module text that could replace the wrapper's `Object.freeze` or reassign a phase target. */
  ENTRY_SHAPE: 'OEIR_COMPONENT_PACKAGE_ENTRY_SHAPE',
} as const;

/** One token of {@link COMPONENT_ABI_DIAGNOSTIC}. */
export type ComponentAbiDiagnosticCode =
  (typeof COMPONENT_ABI_DIAGNOSTIC)[keyof typeof COMPONENT_ABI_DIAGNOSTIC];

/** The exact phase members ABI v1 freezes, in the declared order. */
const V1_PHASES: readonly ComponentManifestPhase[] = ['mount', 'claim', 'ssr'];

/** The one member ABI v1 freezes beside the phases: the entry's diagnostic `source` label. */
const V1_ENTRY_SOURCE_MEMBER = 'source';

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

/**
 * The object literal a frozen ABI v1 entry is declared with: exactly
 * `Object.freeze({ ... })` with one object-literal argument. This is the
 * syntactic wrapper match; the witness separately refuses module text that can
 * make that `Object`/`Object.freeze` reference non-intrinsic.
 *
 * Returns the literal for the canonical frozen shape, `'unfrozen'` when the
 * initializer is a bare object literal (present but not frozen) and `null` when
 * it is not statically an object literal at all (a reference, an arbitrary
 * call): that last case keeps the existing "not statically present" diagnostic.
 */
function frozenEntryLiteral(
  initializer: ts.Expression | undefined,
): ts.ObjectLiteralExpression | 'unfrozen' | null {
  if (initializer === undefined) return null;
  if (ts.isObjectLiteralExpression(initializer)) return 'unfrozen';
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

/**
 * One statically named entry member. `null` means the member cannot be
 * witnessed: a spread, a computed name, a shorthand or method form has no
 * statically declarable frozen value.
 */
function entryMember(
  node: ts.ObjectLiteralElementLike,
): { readonly name: string; readonly assignment: ts.PropertyAssignment } | null {
  if (!ts.isPropertyAssignment(node)) return null;
  const name = node.name;
  if (!ts.isIdentifier(name) && !ts.isStringLiteral(name)) return null;
  return { name: name.text, assignment: node };
}

/**
 * The module-scope declarations that statically name an immutable function
 * value: a function declaration, or a `const` binding initialised with a
 * function/arrow expression. A `let`/`var` binding is mutable, so it cannot
 * prove callability. Aliases are deliberately not followed, so a target that is
 * not decidable here fails closed at the witness.
 */
function callableDeclarations(sourceFile: ts.SourceFile): ReadonlySet<string> {
  const names = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement)) {
      if (statement.name !== undefined) names.add(statement.name.text);
      continue;
    }
    if (!ts.isVariableStatement(statement)) continue;
    if ((statement.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name)) continue;
      const { initializer } = declaration;
      if (
        initializer !== undefined &&
        (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
      ) {
        names.add(declaration.name.text);
      }
    }
  }
  return names;
}

/**
 * The targets an assignment, increment/decrement or non-declaration `for…of`/
 * `for…in` head in the module text writes, with destructuring patterns flattened
 * to the identifiers and member expressions they write. Nested bodies are
 * included: a helper the module calls before the entry is created can still
 * tamper. The witness rejects a write that could replace the intrinsic
 * `Object.freeze` wrapper or reassign a phase target.
 */
function writtenExpressions(sourceFile: ts.SourceFile): readonly ts.Expression[] {
  const written: ts.Expression[] = [];
  const collect = (target: ts.Expression): void => {
    if (ts.isParenthesizedExpression(target)) collect(target.expression);
    else if (ts.isObjectLiteralExpression(target)) {
      for (const property of target.properties) {
        if (ts.isPropertyAssignment(property)) collect(property.initializer);
        else if (ts.isShorthandPropertyAssignment(property)) written.push(property.name);
        else if (ts.isSpreadAssignment(property)) collect(property.expression);
      }
    } else if (ts.isArrayLiteralExpression(target)) {
      for (const element of target.elements) {
        if (ts.isOmittedExpression(element)) continue;
        collect(ts.isSpreadElement(element) ? element.expression : element);
      }
    } else written.push(target);
  };
  const visit = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      collect(node.left);
    } else if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      collect(node.operand);
    } else if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      // The assignment form `for (target of …)` / `for (target in …)` writes the
      // target on each iteration; only the declaration form (`for (const x of …)`)
      // introduces a new binding. The target can also be a destructuring pattern.
      if (!ts.isVariableDeclarationList(node.initializer)) collect(node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return written;
}

/** Whether this expression is the intrinsic `Object` reference, modulo parentheses. */
function isObjectReference(node: ts.Node): boolean {
  const inner = ts.isParenthesizedExpression(node) ? node.expression : node;
  return ts.isIdentifier(inner) && inner.text === 'Object';
}

/** Whether writing this target can replace the intrinsic `Object` or its `freeze`. */
function replacesObjectFreeze(target: ts.Expression): boolean {
  if (ts.isIdentifier(target)) return target.text === 'Object';
  if (ts.isPropertyAccessExpression(target)) {
    return target.name.text === 'freeze' && isObjectReference(target.expression);
  }
  // `Object[...] = …` cannot be proven to write a different member, so a
  // computed write through `Object` fails closed too.
  return ts.isElementAccessExpression(target) && isObjectReference(target.expression);
}

/** Whether a binding pattern introduces the name `Object`. */
function bindsObjectName(name: ts.BindingName): boolean {
  if (ts.isIdentifier(name)) return name.text === 'Object';
  return name.elements.some(
    (element) => !ts.isOmittedExpression(element) && bindsObjectName(element.name),
  );
}

/** Whether this top-level statement declares a module-scope `Object` binding. */
function declaresObject(statement: ts.Statement): boolean {
  if (ts.isImportDeclaration(statement)) {
    const clause = statement.importClause;
    if (clause === undefined) return false;
    if (clause.name?.text === 'Object') return true;
    const bindings = clause.namedBindings;
    if (bindings === undefined) return false;
    return ts.isNamespaceImport(bindings)
      ? bindings.name.text === 'Object'
      : bindings.elements.some((element) => element.name.text === 'Object');
  }
  if (ts.isImportEqualsDeclaration(statement)) return statement.name.text === 'Object';
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.some((declaration) =>
      bindsObjectName(declaration.name),
    );
  }
  if (
    ts.isFunctionDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    ts.isEnumDeclaration(statement) ||
    ts.isModuleDeclaration(statement)
  ) {
    const name = statement.name;
    return name !== undefined && ts.isIdentifier(name) && name.text === 'Object';
  }
  return false;
}

/**
 * The exported binding the row declares as its entry, when the module has one:
 * the declaration plus whether its declaration list is `const`. The frozen ABI
 * entry is always an exported `const`; a mutable binding fails the witness.
 */
function findEntryDeclaration(
  sourceFile: ts.SourceFile,
  entryName: string,
): { readonly initializer: ts.Expression | undefined; readonly declaredWithConst: boolean } | null {
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const exported = statement.modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    );
    if (exported !== true) continue;
    const declaredWithConst = (statement.declarationList.flags & ts.NodeFlags.Const) !== 0;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== entryName) continue;
      return { initializer: declaration.initializer, declaredWithConst };
    }
  }
  return null;
}

/** One coded ENTRY_SHAPE failure: the entry is present but not the frozen ABI v1 shape. */
function entryShapeFailure(identity: string, file: string, message: string): never {
  fail(
    COMPONENT_ABI_DIAGNOSTIC.ENTRY_SHAPE,
    `component "${identity}": ${message} Rebuild the package with the recipe lane that emits ` +
      'the frozen ABI v1 entry.',
    file,
  );
}

/**
 * The artifact witness (ADR-0186 D-4/D-7): the declared `entry` must be
 * statically present in the resolved compiled module's static text as an
 * exported `const` bound to the intrinsic `Object.freeze({ ... })`, whose
 * members are exactly the declared phase members plus the `source` label; every
 * phase value must name an immutable module-scope function declaration or
 * `const` function-valued binding. Module text that could neutralize the
 * wrapper (a module-scope `Object` binding, or a write to `Object` or
 * `Object.freeze`) or reassign a phase target is refused, and a property-access
 * phase target is not resolvable and fails closed. This proves the frozen ABI v1
 * entry wrapper, binding kind, member set and the statically decidable
 * callability of the phase targets — not behavior or runtime signatures. An
 * alias of `Object` and reflective tampering are residuals this syntactic
 * witness does not follow. It turns a mismatch into a coded authored-package
 * diagnostic before any import row is emitted, instead of a bundler "missing
 * export" far from the cause.
 */
export function witnessComponentEntry(
  moduleText: string,
  moduleSpecifier: string,
  row: ComponentManifestComponent,
): void {
  const file = moduleSpecifier;
  const identity = `${row.module}#${row.export}`;
  const sourceFile = ts.createSourceFile(file, moduleText, ts.ScriptTarget.Latest, true);
  const entry = findEntryDeclaration(sourceFile, row.entry);
  if (entry === null) {
    fail(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_MISSING,
      `component "${identity}" declares entry "${row.entry}" but the resolved module ` +
        `"${moduleSpecifier}" does not statically export it. The manifest and the shipped ` +
        'artifact disagree: rebuild the package from its compiled module.',
      file,
    );
  }
  if (!entry.declaredWithConst) {
    entryShapeFailure(
      identity,
      file,
      `entry "${row.entry}" is declared with a mutable binding; the frozen ABI v1 entry must be ` +
        'an exported `const`.',
    );
  }
  const literal = frozenEntryLiteral(entry.initializer);
  if (literal === null) {
    fail(
      COMPONENT_ABI_DIAGNOSTIC.ENTRY_MISSING,
      `component "${identity}" entry "${row.entry}" in module "${moduleSpecifier}" is not an ` +
        'object literal, so the declared phase members cannot be witnessed. Rebuild the package ' +
        'with the recipe lane that emits the frozen entry.',
      file,
    );
  }
  if (literal === 'unfrozen') {
    entryShapeFailure(
      identity,
      file,
      `entry "${row.entry}" is a plain object literal; the frozen ABI v1 entry must be exactly ` +
        '`Object.freeze({ ... })` with one object-literal argument.',
    );
  }
  const written = writtenExpressions(sourceFile);
  if (sourceFile.statements.some(declaresObject) || written.some(replacesObjectFreeze)) {
    entryShapeFailure(
      identity,
      file,
      `entry "${row.entry}" is created through a module-scope \`Object\`/\`Object.freeze\` that ` +
        'the module text can shadow or reassign; the frozen ABI v1 entry must be exactly the ' +
        'intrinsic `Object.freeze({ ... })`.',
    );
  }
  const members = new Map<string, ts.PropertyAssignment>();
  for (const property of literal.properties) {
    const member = entryMember(property);
    if (member === null) {
      entryShapeFailure(
        identity,
        file,
        `entry "${row.entry}" has a member that is not a statically named property assignment; ` +
          'the frozen member set cannot be witnessed.',
      );
    }
    if (members.has(member.name)) {
      entryShapeFailure(
        identity,
        file,
        `entry "${row.entry}" declares member "${member.name}" more than once.`,
      );
    }
    members.set(member.name, member.assignment);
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
  const frozenMembers = [...row.phases, V1_ENTRY_SOURCE_MEMBER];
  for (const name of members.keys()) {
    if (!frozenMembers.includes(name)) {
      entryShapeFailure(
        identity,
        file,
        `entry "${row.entry}" exposes member ${JSON.stringify(name)}, which ABI v1 does not ` +
          `freeze (expected exactly ${JSON.stringify(frozenMembers)}). Adding a phase member ` +
          'requires a new ABI generation (ADR-0186 D-4), not an additive field.',
      );
    }
  }
  const callable = callableDeclarations(sourceFile);
  const reassigned = new Set(
    written
      .filter((target): target is ts.Identifier => ts.isIdentifier(target))
      .map((target) => target.text),
  );
  for (const phase of row.phases) {
    const target = members.get(phase)!.initializer;
    // The frozen emitter emits bare identifiers; a property-access target is a
    // reference this static witness cannot prove callable, so it fails closed.
    if (!ts.isIdentifier(target)) {
      entryShapeFailure(
        identity,
        file,
        `entry "${row.entry}" phase "${phase}" is not a bare identifier; the frozen ABI v1 ` +
          `witness resolves only module-scope phase targets in module "${moduleSpecifier}".`,
      );
    }
    if (reassigned.has(target.text)) {
      entryShapeFailure(
        identity,
        file,
        `entry "${row.entry}" phase "${phase}" names "${target.text}", which the module text ` +
          'reassigns; the frozen ABI v1 entry must name immutable phase functions.',
      );
    }
    if (!callable.has(target.text)) {
      entryShapeFailure(
        identity,
        file,
        `entry "${row.entry}" phase "${phase}" is not a reference to a module-scope function ` +
          `declaration or const function-valued binding in module "${moduleSpecifier}".`,
      );
    }
  }
  const source = members.get(V1_ENTRY_SOURCE_MEMBER);
  if (source === undefined) {
    entryShapeFailure(
      identity,
      file,
      `entry "${row.entry}" has no "${V1_ENTRY_SOURCE_MEMBER}" label; the frozen ABI v1 entry ` +
        `carries exactly ${JSON.stringify(frozenMembers)}.`,
    );
  }
  if (!ts.isStringLiteral(source.initializer) || source.initializer.text.length === 0) {
    entryShapeFailure(
      identity,
      file,
      `entry "${row.entry}" member "${V1_ENTRY_SOURCE_MEMBER}" is not a non-empty string ` +
        'literal, so the shipped label cannot be read statically.',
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

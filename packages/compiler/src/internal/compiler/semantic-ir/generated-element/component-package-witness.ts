/**
 * The ADR-0186 artifact witness: the declared ABI v1 entry must be statically
 * present in the resolved compiled module as an exported frozen const whose
 * phase targets are immutable module-scope callables.
 *
 * Split out of `component-package.ts` (Alpha18 wave 5) as a verbatim move; the
 * entry re-exports this module's surface unchanged.
 */

import ts from 'typescript';
import type { ComponentManifestComponent } from '@openelement/protocol/manifest';
import {
  COMPONENT_ABI_DIAGNOSTIC,
  V1_ENTRY_SOURCE_MEMBER,
  fail,
} from './component-package-contract.ts';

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

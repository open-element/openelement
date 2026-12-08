/**
 * The resolver analysis and resolution API: context-sensitive scans, reads/captures/TDZ, the §5 expression resolution and the module facade.
 *
 * Split out of `scope-resolution.ts` (Alpha18 bigpass-l2); every body below is
 * the original resolver's method text moved verbatim. The methods live in a
 * receiver-typed table that `scope-resolution-core.ts` installs on the ONE
 * resolver prototype: scope construction, statement walking, expression
 * classification and the §5 resolution API all share one mutable resolver
 * state and call each other in both directions, so a table keeps the bodies
 * byte-identical while every module stays a DAG leaf that imports only the
 * type of the shared receiver.
 */

import ts from 'typescript';
import { isComponentTag } from './attribute-classification.ts';
import {
  bindingKey,
  CONTEXT_REFUSAL_FACTS,
  isNewTarget,
  isScopeFunctionNode,
  REACTIVE_KINDS,
  TRACKED_MODES,
  type BindingOrigin,
  type BindingId,
  type EvaluationMode,
  type ExpressionResolution,
  type MutableBinding,
  type ResolvedBinding,
  type ResolvedModule,
  type ResolvedRead,
  type ComponentFunction,
  type ScopeDiagnostic,
  type ScopeNode,
  type UnresolvedRead,
} from './scope-resolution-contract.ts';
import type { ScopeResolver } from './scope-resolution-core.ts';

function describeOrigin(origin: BindingOrigin): string {
  if (origin.form === 'import') {
    const imported = origin.importedName === null ? 'default' : origin.importedName;
    return `import '${imported}' from '${origin.specifier}' was not classified by the host`;
  }
  if (origin.form === 'builtin') return `builtin global '${origin.name}' has no reactive kind`;
  if (origin.form === 'prop-param') return 'the props parameter';
  if (origin.form === 'prop-param-member') return 'a destructured props parameter member';
  return 'the binding has no host classification';
}

function withoutErasedParentWrappers(expression: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(expression.parent) ||
    ts.isNonNullExpression(expression.parent) ||
    ts.isAsExpression(expression.parent) ||
    ts.isTypeAssertionExpression(expression.parent) ||
    ts.isSatisfiesExpression(expression.parent)
  ) {
    expression = expression.parent;
  }
  return expression;
}

/** Return the top-level field read at this occurrence, if the receiver stays local. */
function directPropMember(identifier: ts.Identifier): string | null {
  const receiver = withoutErasedParentWrappers(identifier);
  const access = receiver.parent;
  if (!ts.isPropertyAccessExpression(access) && !ts.isElementAccessExpression(access)) return null;
  if (access.expression !== receiver) return null;

  // A method or tag gets the props record as its JavaScript receiver.
  const callee = withoutErasedParentWrappers(access);
  if (
    (ts.isCallExpression(callee.parent) && callee.parent.expression === callee) ||
    (ts.isTaggedTemplateExpression(callee.parent) && callee.parent.tag === callee)
  ) {
    return null;
  }
  if (ts.isPropertyAccessExpression(access)) return access.name.text;
  const key = access.argumentExpression;
  return ts.isStringLiteralLike(key) || ts.isNumericLiteral(key) ? key.text : null;
}

export const analysisMethods = {
  // ── Context-sensitive fail-closed scans (§4) ─────────────────────────────

  /** `eval` anywhere in the module is dynamic scope; `with` is caught per statement. */
  scanDynamicScope(this: ScopeResolver): void {
    const visit = (node: ts.Node): void => {
      if (
        ts.isIdentifier(node) &&
        node.text === 'eval' &&
        this.isValueReference(node) &&
        this.lookupAuthored(this.scopeAt(node.getStart(this.sf)), 'eval') === undefined
      ) {
        this.report(
          CONTEXT_REFUSAL_FACTS.dynamicScope.code,
          CONTEXT_REFUSAL_FACTS.dynamicScope.message,
          node,
        );
      }
      ts.forEachChild(node, (child) => {
        if (!ts.isPartOfTypeNode(child)) visit(child);
      });
    };
    visit(this.sf);
  },

  /**
   * A function component has no `this`/`arguments`/`super`/`new.target`; their
   * presence is diagnostic (§4). Class subtrees are skipped: a class member's
   * `this`/`arguments`/`super` are legal JavaScript, and class authoring is
   * outside this frontend rather than scope-resolved here.
   */
  scanComponent(this: ScopeResolver, component: ComponentFunction): void {
    const visit = (node: ts.Node): void => {
      if (ts.isClassLike(node)) return;
      if (node.kind === ts.SyntaxKind.ThisKeyword) {
        this.report(
          CONTEXT_REFUSAL_FACTS.thisRead.code,
          CONTEXT_REFUSAL_FACTS.thisRead.message,
          node,
        );
        return;
      }
      if (node.kind === ts.SyntaxKind.SuperKeyword) {
        this.report(
          CONTEXT_REFUSAL_FACTS.superRead.code,
          CONTEXT_REFUSAL_FACTS.superRead.message,
          node,
        );
        return;
      }
      if (isNewTarget(node)) {
        this.report(
          CONTEXT_REFUSAL_FACTS.newTarget.code,
          CONTEXT_REFUSAL_FACTS.newTarget.message,
          node,
        );
        return;
      }
      if (ts.isIdentifier(node) && node.text === 'arguments' && this.isValueReference(node)) {
        this.report(
          CONTEXT_REFUSAL_FACTS.argumentsRead.code,
          CONTEXT_REFUSAL_FACTS.argumentsRead.message,
          node,
        );
        return;
      }
      ts.forEachChild(node, (child) => {
        if (!ts.isPartOfTypeNode(child)) visit(child);
      });
    };
    visit(component);
  },

  // ── Identifier reads, captures, dependencies (§5) ────────────────────────

  /**
   * True when an identifier occurrence in an expression is a *value read*
   * (not a property name, declaration name, label, JSX attribute name, ...).
   * JSX component tags (`<Row/>`) are reads; intrinsic tags (`<div>`) are not.
   */
  isValueReference(this: ScopeResolver, identifier: ts.Identifier): boolean {
    const parent = identifier.parent as ts.Node | undefined;
    if (parent === undefined) return false;
    if (ts.isPropertyAccessExpression(parent)) return parent.expression === identifier;
    if (ts.isQualifiedName(parent)) return false;
    if (ts.isPropertyAssignment(parent)) return parent.name !== identifier;
    if (ts.isShorthandPropertyAssignment(parent)) return parent.name === identifier;
    if (ts.isBindingElement(parent)) return false;
    // A type-parameter declaration name is not a value position (A3 follow-up:
    // generic arrows are admitted by the erasure set).
    if (ts.isTypeParameterDeclaration(parent)) return false;
    if (ts.isVariableDeclaration(parent)) return parent.name !== identifier;
    if (ts.isParameter(parent)) return parent.name !== identifier;
    if (
      ts.isFunctionDeclaration(parent) ||
      ts.isFunctionExpression(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isClassExpression(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isGetAccessorDeclaration(parent) ||
      ts.isSetAccessorDeclaration(parent)
    ) {
      return false;
    }
    if (
      ts.isImportClause(parent) ||
      ts.isImportSpecifier(parent) ||
      ts.isNamespaceImport(parent) ||
      ts.isImportEqualsDeclaration(parent) ||
      ts.isExportSpecifier(parent) ||
      ts.isNamespaceExport(parent)
    ) {
      return false;
    }
    if (ts.isLabeledStatement(parent)) return false;
    if (ts.isBreakStatement(parent) || ts.isContinueStatement(parent)) return false;
    if (ts.isJsxAttribute(parent)) return false;
    if (ts.isJsxNamespacedName(parent)) return false;
    if (ts.isMetaProperty(parent)) return false;
    if (
      ts.isJsxOpeningElement(parent) ||
      ts.isJsxSelfClosingElement(parent) ||
      ts.isJsxClosingElement(parent)
    ) {
      if (parent.tagName !== identifier) return false;
      // `<Row/>` references a binding; `<div>`/`<my-el>` are intrinsic tags.
      // The case rule is the ONE component-tag predicate, shared with the
      // function frontend's `isValueIdentifier`.
      return isComponentTag(identifier.text);
    }
    return true;
  },

  /** §5 captures: the read sits inside more function boundaries than the binding. */
  isCapture(this: ScopeResolver, readScope: ScopeNode, binding: MutableBinding): boolean {
    if (binding.origin.form === 'builtin') return false;
    return readScope.record.functionDepth > binding.scope.record.functionDepth;
  },

  // ── TDZ: the provable bound (§4.1) ───────────────────────────────────────

  /** Control flow / nested execution that makes the straight-line bound unprovable. */
  isTdzBarrier(this: ScopeResolver, node: ts.Node): boolean {
    if (
      ts.isIfStatement(node) ||
      ts.isForStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isWhileStatement(node) ||
      ts.isDoStatement(node) ||
      ts.isSwitchStatement(node) ||
      ts.isCaseClause(node) ||
      ts.isDefaultClause(node) ||
      ts.isTryStatement(node) ||
      ts.isCatchClause(node) ||
      ts.isLabeledStatement(node) ||
      ts.isWithStatement(node) ||
      isScopeFunctionNode(node)
    ) {
      return true;
    }
    if (ts.isConditionalExpression(node)) return true;
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      return (
        kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        kind === ts.SyntaxKind.BarBarToken ||
        kind === ts.SyntaxKind.QuestionQuestionToken
      );
    }
    return false;
  },

  /**
   * A static TDZ diagnostic is emitted ONLY inside this provable bound: a
   * same-scope straight-line read at or before the declaring (statement,
   * declarator) slot. Everything uncertain stays non-diagnostic (§4.1).
   */
  tdzDiagnostic(
    this: ScopeResolver,
    identifier: ts.Identifier,
    binding: MutableBinding,
  ): ScopeDiagnostic | null {
    const slot = binding.declarationSlot;
    if (slot === null) return null;
    const scope = binding.scope;
    if (scope.statements === null) return null;
    const kinds = binding.declarations.map((declaration) => declaration.kind);
    if (!kinds.every((kind) => kind === 'let' || kind === 'const' || kind === 'class')) {
      return null;
    }
    if (this.scopeAt(identifier.getStart(this.sf)) !== scope) return null;
    const owner = scope.bodyOwner;
    if (owner === null) return null;

    let current: ts.Node = identifier;
    let declarator: ts.VariableDeclaration | null = null;
    for (;;) {
      const parent = current.parent as ts.Node | undefined;
      if (parent === undefined) return null;
      if (parent === owner) break;
      if (this.isTdzBarrier(parent)) return null;
      if (ts.isVariableDeclaration(parent)) declarator = parent;
      current = parent;
    }
    if (!ts.isStatement(current)) return null;
    const statementIndex = scope.statementIndex.get(current);
    if (statementIndex === undefined) return null;

    let readDeclaratorIndex = 0;
    let readStatementIndex = statementIndex;
    if (declarator !== null) {
      const list = declarator.parent;
      if (ts.isVariableDeclarationList(list) && ts.isVariableStatement(list.parent)) {
        const statement = list.parent;
        const index = scope.statementIndex.get(statement);
        if (index === undefined) return null;
        readStatementIndex = index;
        readDeclaratorIndex = list.declarations.indexOf(declarator);
      }
    }
    const provable =
      readStatementIndex < slot.statementIndex ||
      (readStatementIndex === slot.statementIndex && readDeclaratorIndex <= slot.declaratorIndex);
    if (!provable) return null;
    return {
      severity: 'error',
      code: 'OEIR_TDZ_READ',
      message:
        `block-scoped '${binding.id.name}' is read before its declaration initializes it ` +
        '(provable same-block straight-line read; TDZ otherwise stays a runtime state)',
      span: this.spanOfNode(identifier),
      origin: 'source',
    };
  },

  // ── §5 expression resolution ─────────────────────────────────────────────

  resolveExpression(
    this: ScopeResolver,
    node: ts.Node,
    mode: EvaluationMode,
  ): ExpressionResolution {
    const reads: ResolvedRead[] = [];
    const seen = new Set<string>();
    const diagnostics: ScopeDiagnostic[] = [];
    const unresolvedReads: UnresolvedRead[] = [];
    const dependencies: BindingId[] = [];
    const captures: BindingId[] = [];
    const resolvedByKey = new Map<string, MutableBinding>();
    const propMembers = new Map<string, Set<string> | null>();

    const visit = (current: ts.Node): void => {
      if (ts.isIdentifier(current) && this.isValueReference(current)) {
        const start = current.getStart(this.sf);
        const readScope = this.scopeAt(start);
        const binding = this.lookup(readScope, current.text);
        if (binding === undefined) {
          const span = this.spanOfNode(current);
          unresolvedReads.push({ name: current.text, span });
          diagnostics.push({
            severity: 'error',
            code: 'OEIR_UNRESOLVED_BINDING',
            message: `unresolved identifier '${current.text}'`,
            span,
            origin: 'source',
          });
          return;
        }
        if (binding.importInfo?.typeOnly === true || binding.role === 'type') {
          diagnostics.push({
            severity: 'error',
            code: 'OEIR_TYPE_ONLY_VALUE_READ',
            message: `type-only binding '${current.text}' is read in a value position`,
            span: this.spanOfNode(current),
            origin: 'source',
          });
        }
        const tdz = this.tdzDiagnostic(current, binding);
        if (tdz !== null) diagnostics.push(tdz);
        // A binding DECLARED inside the expression being lowered (an arrow or
        // function parameter, or a nested local) is expression-local: it is
        // not a component/host read and must not become a host binding. The
        // handler/ref channels make this reachable from authored JSX
        // (`onClick={(event) => ...}`, `ref={(el) => ...}`).
        const expressionStart = node.getStart(this.sf);
        const declaredInsideExpression =
          binding.declarationSpan.start >= expressionStart &&
          binding.declarationSpan.start < node.getEnd();
        if (declaredInsideExpression) return;
        const key = bindingKey(binding.id);
        if (binding.origin.form === 'prop-param' && propMembers.get(key) !== null) {
          const field = directPropMember(current);
          if (field === null) {
            propMembers.set(key, null);
          } else {
            const fields = propMembers.get(key) ?? new Set<string>();
            fields.add(field);
            propMembers.set(key, fields);
          }
        }
        if (!seen.has(key)) {
          seen.add(key);
          resolvedByKey.set(key, binding);
          reads.push({
            name: current.text,
            binding: binding.id,
            value: binding.value,
            span: this.spanOfNode(current),
            capture: this.isCapture(readScope, binding),
            ...(binding.origin.form === 'prop-param-member'
              ? { propMember: binding.origin.propName }
              : {}),
          });
        }
        return;
      }
      ts.forEachChild(current, (child) => {
        if (!ts.isPartOfTypeNode(child)) visit(child);
      });
    };
    visit(node);

    if (TRACKED_MODES.has(mode)) {
      for (const read of reads) {
        const binding = resolvedByKey.get(bindingKey(read.binding));
        if (binding === undefined) continue;
        if (REACTIVE_KINDS.has(binding.value)) {
          dependencies.push(binding.id);
          continue;
        }
        if (binding.value === 'unknown') {
          diagnostics.push({
            severity: 'error',
            code: 'OEIR_UNCLASSIFIED_BINDING',
            message:
              `binding '${binding.id.name}' has an unknown value kind in a tracked slot; ` +
              `${describeOrigin(binding.origin)}`,
            span: read.span,
            origin: 'source',
          });
        }
      }
    }
    for (const read of reads) {
      if (read.capture) captures.push(read.binding);
    }
    return {
      mode,
      reads: reads.map((read) => {
        const fields = propMembers.get(bindingKey(read.binding));
        return fields === undefined
          ? read
          : { ...read, propMembers: fields === null ? null : [...fields] };
      }),
      captures,
      dependencies,
      unresolvedReads,
      diagnostics,
    };
  },

  resolveIdentifier(this: ScopeResolver, node: ts.Identifier): ResolvedBinding | undefined {
    const scope = this.scopeAt(node.getStart(this.sf));
    const binding =
      this.lookupAuthored(scope, node.text) ?? this.builtinBinding(node.text) ?? undefined;
    return binding === undefined ? undefined : this.viewOf(binding);
  },

  facade(this: ScopeResolver): ResolvedModule {
    // Materialise the frozen views after the build so value kinds are final.
    const bindings = this.authoredBindings.map((binding) => this.viewOf(binding));
    return {
      moduleId: this.file,
      file: this.file,
      sourceFile: this.sf,
      diagnostics: Object.freeze([...this.diagnostics]),
      scopes: Object.freeze([...this.scopes]),
      bindings: Object.freeze(bindings),
      resolveExpression: (node, mode) => this.resolveExpression(node, mode),
      resolveIdentifier: (node) => this.resolveIdentifier(node),
    };
  },
};

export type AnalysisMethods = typeof analysisMethods;

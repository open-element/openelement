/** Resolve reads, captures, dependencies and provable TDZ diagnostics. */
import ts from 'typescript';
import { BROWSER_DOM_GLOBALS } from './builtin-globals.ts';
import { isBindingWrite, isValueIdentifier } from './expression-refusals.ts';
import {
  bindingKey,
  CONTEXT_REFUSAL_FACTS,
  isNewTarget,
  isScopeFunctionNode,
  REACTIVE_KINDS,
  TRACKED_MODES,
  unwrapExpression,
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
  type SourceSpan,
  type UnresolvedRead,
} from './scope-resolution-contract.ts';
import type { ScopeResolver } from './scope-resolution-core.ts';

const BROWSER_GLOBAL_SSR_CODE = 'OEIR_BROWSER_GLOBAL_IN_SSR';
const CLIENT_EXPRESSION_INTRINSICS: ReadonlySet<string> = new Set([
  'effect',
  'onConnect',
  'onDispose',
  'onError',
  'onPropertyChange',
  'provideContext',
]);

function browserGlobalSsrReason(name: string): string {
  return (
    `browser/DOM global '${name}' is client-only and cannot be read during SSR setup, ` +
    'computed(), or render expressions'
  );
}

function browserGlobalSsrFix(name: string): string {
  return (
    `move the ${name} access into effect(), onConnect(), onDispose(), ref(...), ` +
    'or a JSX event handler'
  );
}

function browserGlobalSsrDiagnostic(name: string, span: SourceSpan): ScopeDiagnostic {
  const reason = browserGlobalSsrReason(name);
  const fix = browserGlobalSsrFix(name);
  return {
    severity: 'error',
    code: BROWSER_GLOBAL_SSR_CODE,
    message: `${reason}; fix: ${fix}`,
    reason,
    fix,
    span,
    origin: 'source',
  };
}

function isDescendantOf(node: ts.Node, ancestor: ts.Node): boolean {
  for (let current: ts.Node | undefined = node; current !== undefined; current = current.parent) {
    if (current === ancestor) return true;
  }
  return false;
}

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
        this.lookupAuthored(node) === undefined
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
    // Top-level setup expression statements outside the admitted client-hook
    // intrinsics are refused by the component grammar anyway; when they touch
    // a Tier 2 global, report the same actionable client-only diagnostic
    // instead of only the generic statement refusal. Nested functions are
    // skipped (their own lowering owns their evaluation boundary).
    const body = component.body;
    if (body === undefined || !ts.isBlock(body) || this.clientOnlyModule) return;
    const isAdmittedClientHook = (statement: ts.ExpressionStatement): boolean => {
      const expression = unwrapExpression(statement.expression);
      if (!ts.isCallExpression(expression)) return false;
      const callee = unwrapExpression(expression.expression);
      if (!ts.isIdentifier(callee)) return false;
      const binding = this.lookupAuthored(callee);
      return (
        binding !== undefined &&
        binding.origin.form === 'import' &&
        binding.origin.specifier === '@openelement/element' &&
        binding.origin.importedName !== null &&
        CLIENT_EXPRESSION_INTRINSICS.has(binding.origin.importedName)
      );
    };
    const scan = (node: ts.Node): void => {
      if (ts.isFunctionLike(node) || ts.isClassLike(node) || ts.isPartOfTypeNode(node)) return;
      if (
        ts.isIdentifier(node) &&
        this.isValueReference(node) &&
        this.lookupAuthored(node) === undefined &&
        BROWSER_DOM_GLOBALS.has(node.text)
      ) {
        this.diagnostics.push(browserGlobalSsrDiagnostic(node.text, this.spanOfNode(node)));
      }
      ts.forEachChild(node, scan);
    };
    for (const statement of body.statements) {
      if (!ts.isExpressionStatement(statement) || isAdmittedClientHook(statement)) continue;
      scan(statement.expression);
    }
  },

  // ── Identifier reads, captures, dependencies (§5) ────────────────────────

  /**
   * True when an identifier occurrence in an expression is a *value read*
   * (not a property name, declaration name, label, JSX attribute name, ...).
   * JSX component tags (`<Row/>`) are reads; intrinsic tags (`<div>`) are not.
   */
  isValueReference(this: ScopeResolver, identifier: ts.Identifier): boolean {
    const parent = identifier.parent as ts.Node | undefined;
    // Keep scope-only exclusions separate from lowering. Detached names, type
    // parameters and class fields are outside the resolver's value positions.
    if (!parent || ts.isTypeParameterDeclaration(parent) || ts.isPropertyDeclaration(parent)) {
      return false;
    }
    if (ts.isVariableDeclaration(parent) || ts.isParameter(parent))
      return parent.name !== identifier;
    return isValueIdentifier(identifier);
  },

  /** §5 captures: the read sits inside more function boundaries than the binding. */
  isCapture(this: ScopeResolver, readScope: ScopeNode, binding: MutableBinding): boolean {
    if (binding.origin.form === 'builtin') return false;
    return readScope.record.functionDepth > binding.scope.record.functionDepth;
  },

  // ── TDZ: the provable bound (§4.1) ───────────────────────────────────────

  /** Control flow / nested execution that makes the straight-line bound unprovable. */
  isTdzBarrier(this: ScopeResolver, node: ts.Node, child: ts.Node): boolean {
    // Only undefined triggers the default. Computed keys and assignment
    // targets in the same pattern still run unconditionally.
    if (ts.isBindingElement(node)) return node.initializer === child;
    if (ts.isShorthandPropertyAssignment(node)) return node.objectAssignmentInitializer === child;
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
      (isScopeFunctionNode(node) && node.name !== child)
    ) {
      return true;
    }
    if (ts.isConditionalExpression(node)) return true;
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      return (
        // An alias or array default is parsed as an assignment. Only
        // assignment patterns can skip its RHS, ordinary literals cannot.
        (kind === ts.SyntaxKind.EqualsToken && node.right === child && isBindingWrite(node)) ||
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
      if (this.isTdzBarrier(parent, current)) return null;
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

  /**
   * A top-level `effect(...)` statement is lowered by the function frontend as
   * a connection-scoped hook: the whole expression (callback included) runs
   * only on the client. Recognition is binding provenance, like the lifecycle
   * intrinsics themselves, never a callee spelling.
   */
  isCanonicalEffectCall(this: ScopeResolver, root: ts.Node): boolean {
    if (!ts.isCallExpression(root)) return false;
    const callee = unwrapExpression(root.expression);
    if (!ts.isIdentifier(callee)) return false;
    const binding = this.lookupAuthored(callee);
    return (
      binding !== undefined &&
      binding.origin.form === 'import' &&
      binding.origin.specifier === '@openelement/element' &&
      binding.origin.importedName === 'effect'
    );
  },

  /**
   * Tier 2 browser/DOM globals are admitted only in client-only scopes:
   * - inside a client-only component module (`ssr: false` / `hydrate: 'only'`);
   * - inside a JSX event handler / event-helper function (the whole callback
   *   is deferred to the browser);
   * - inside a lifecycle, ref or effect callback expression lowered in
   *   `handler` mode (the whole callback is deferred to the browser).
   */
  isClientOnlyGlobalRead(
    this: ScopeResolver,
    identifier: ts.Identifier,
    node: ts.Node,
    mode: EvaluationMode,
    eventRoot: ts.FunctionLikeDeclaration | undefined,
  ): boolean {
    if (this.clientOnlyModule) return true;
    if (eventRoot !== undefined) return isDescendantOf(identifier, eventRoot);
    if (mode !== 'handler') return false;
    const root = unwrapExpression(node);
    if (isScopeFunctionNode(root)) return true;
    return this.isCanonicalEffectCall(root);
  },

  resolveExpression(
    this: ScopeResolver,
    node: ts.Node,
    mode: EvaluationMode,
    eventRoot?: ts.FunctionLikeDeclaration,
  ): ExpressionResolution {
    const reads: ResolvedRead[] = [];
    const seen = new Set<string>();
    let writes: Map<string, SourceSpan> | undefined;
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
        let binding = this.lookupAuthored(current, readScope);
        if (binding === undefined) {
          if (this.declaredGlobals.has(current.text)) {
            binding = this.builtinBinding(current.text);
          } else if (BROWSER_DOM_GLOBALS.has(current.text)) {
            if (this.isClientOnlyGlobalRead(current, node, mode, eventRoot)) {
              binding = this.builtinBinding(current.text, true);
            } else {
              const span = this.spanOfNode(current);
              unresolvedReads.push({ name: current.text, span });
              diagnostics.push(browserGlobalSsrDiagnostic(current.text, span));
              return;
            }
          }
        }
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
        if ((mode === 'handler' || mode === 'setup') && isBindingWrite(current)) {
          (writes ??= new Map()).set(key, this.spanOfNode(current));
        }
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
              ? { propMembers: [binding.origin.propName] }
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
        const key = bindingKey(read.binding);
        const write = writes?.get(key);
        if (write) read = { ...read, write };
        const fields = propMembers.get(key);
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
    const binding = this.lookupAuthored(node) ?? this.builtinBinding(node.text);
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
      resolveExpression: (node, mode, eventRoot) => this.resolveExpression(node, mode, eventRoot),
      resolveIdentifier: (node) => this.resolveIdentifier(node),
    };
  },
};

export type AnalysisMethods = typeof analysisMethods;

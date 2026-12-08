/**
 * The resolver scope-construction walk: statements, functions, blocks, classes, loops, switches and binding-name expressions.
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
import { classifyPropsParameter } from './props-parameter.ts';
import {
  CONTEXT_REFUSAL_FACTS,
  isScopeFunctionNode,
  isVarDeclarationList,
  lexicalKindOf,
  unwrapExpression,
} from './scope-resolution-contract.ts';
import type { ScopeResolver } from './scope-resolution-core.ts';
import type {
  CallKindAnswer,
  MutableBinding,
  ScopeFunctionNode,
  ScopeNode,
} from './scope-resolution-contract.ts';

export const statementWalkMethods = {
  // ── Statement walking: build all scopes of the module ────────────────────

  walkStatement(this: ScopeResolver, statement: ts.Statement, scope: ScopeNode): void {
    if (ts.isVariableStatement(statement)) {
      const list = statement.declarationList;
      for (const declaration of list.declarations) {
        const binding = this.declarationBinding.get(declaration.name);
        if (binding !== undefined) this.classifyInitializer(binding, declaration.initializer);
        this.walkExpression(scope, declaration.initializer);
        this.walkBindingNameExpressions(scope, declaration.name);
      }
      return;
    }
    if (ts.isFunctionDeclaration(statement)) {
      this.buildFunctionScope(statement, scope);
      return;
    }
    if (ts.isClassDeclaration(statement)) {
      this.buildClassScope(statement, scope);
      return;
    }
    if (ts.isBlock(statement)) {
      this.buildBlock(statement, scope);
      return;
    }
    if (ts.isExpressionStatement(statement)) {
      this.walkExpression(scope, statement.expression);
      return;
    }
    if (ts.isReturnStatement(statement) || ts.isThrowStatement(statement)) {
      this.walkExpression(scope, statement.expression);
      return;
    }
    if (ts.isIfStatement(statement)) {
      this.walkExpression(scope, statement.expression);
      this.walkEmbeddedStatement(statement.thenStatement, scope);
      if (statement.elseStatement !== undefined) {
        this.walkEmbeddedStatement(statement.elseStatement, scope);
      }
      return;
    }
    if (ts.isWhileStatement(statement) || ts.isDoStatement(statement)) {
      this.walkExpression(scope, statement.expression);
      this.walkEmbeddedStatement(statement.statement, scope);
      return;
    }
    if (ts.isForStatement(statement)) {
      this.buildForScope(statement, scope);
      return;
    }
    if (ts.isForOfStatement(statement) || ts.isForInStatement(statement)) {
      this.buildForScope(statement, scope);
      return;
    }
    if (ts.isSwitchStatement(statement)) {
      this.buildSwitchScope(statement, scope);
      return;
    }
    if (ts.isTryStatement(statement)) {
      this.buildBlock(statement.tryBlock, scope);
      if (statement.catchClause !== undefined) this.buildCatchScope(statement.catchClause, scope);
      if (statement.finallyBlock !== undefined) this.buildBlock(statement.finallyBlock, scope);
      return;
    }
    if (ts.isLabeledStatement(statement)) {
      this.report(
        'OEIR_UNSUPPORTED_LABEL',
        'labels are outside the function-component model; fail closed',
        statement.label,
      );
      this.walkEmbeddedStatement(statement.statement, scope);
      return;
    }
    if (ts.isWithStatement(statement)) {
      this.report(
        CONTEXT_REFUSAL_FACTS.dynamicScope.code,
        'with introduces dynamic scope; forbidden by the static resolution model',
        statement,
      );
      this.walkExpression(scope, statement.expression);
      this.walkEmbeddedStatement(statement.statement, scope);
      return;
    }
    if (ts.isExportAssignment(statement)) {
      if (!statement.isExportEquals) this.walkExpression(scope, statement.expression);
      return;
    }
    // ImportDeclaration, ExportDeclaration, enums/namespaces/import-equals
    // (diagnosed by predeclare), break/continue/empty/debugger: no scoped
    // content beyond what has already been built.
  },

  walkEmbeddedStatement(this: ScopeResolver, statement: ts.Statement, scope: ScopeNode): void {
    if (ts.isBlock(statement)) {
      this.buildBlock(statement, scope);
      return;
    }
    this.walkStatement(statement, scope);
  },

  buildBlock(this: ScopeResolver, block: ts.Block, parent: ScopeNode): void {
    const scope = this.createScope('block', this.spanOfNode(block), block, parent, false);
    this.setStatementList(scope, block, block.statements);
    this.predeclareStatementList(scope, block.statements);
    for (const statement of block.statements) this.walkStatement(statement, scope);
  },

  /** Start of a function scope: after decorators (evaluated outside the body). */
  functionScopeStart(this: ScopeResolver, node: ScopeFunctionNode): number {
    if (ts.canHaveDecorators(node)) {
      const decorators = ts.getDecorators(node);
      const last = decorators?.[decorators.length - 1];
      if (last !== undefined) return last.getEnd();
    }
    return node.getStart(this.sf);
  },

  buildFunctionScope(this: ScopeResolver, node: ScopeFunctionNode, parent: ScopeNode): void {
    const scope = this.createScope(
      'function',
      this.spanOfRange(this.functionScopeStart(node), node.getEnd()),
      node,
      parent,
      true,
    );
    // A named function expression binds its own name only inside its scope
    // (§4); a function declaration's name is the enclosing scope's binding.
    if (ts.isFunctionExpression(node) && node.name !== undefined) {
      this.declareBinding(scope, node.name.text, 'function', node.name, true, null, null);
    }
    for (const parameter of node.parameters) {
      const livePropsParameter =
        this.propsParameters.has(parameter) &&
        classifyPropsParameter(parameter).kind !== 'snapshot';
      if (ts.isIdentifier(parameter.name) && parameter.name.text === 'this') continue;
      this.declarePattern(scope, parameter.name, 'param', true, null, livePropsParameter);
      this.walkBindingNameExpressions(scope, parameter.name);
      this.walkExpression(scope, parameter.initializer);
    }
    const body = node.body;
    if (body === undefined) return; // overload signature: no body scope content
    if (ts.isBlock(body)) {
      this.setStatementList(scope, body, body.statements);
      this.hoistVars(body, scope);
      this.predeclareStatementList(scope, body.statements);
      for (const statement of body.statements) this.walkStatement(statement, scope);
      return;
    }
    this.walkExpression(scope, body);
  },

  buildStaticBlockScope(
    this: ScopeResolver,
    node: ts.ClassStaticBlockDeclaration,
    parent: ScopeNode,
  ): void {
    const scope = this.createScope('function', this.spanOfNode(node), node, parent, true);
    this.setStatementList(scope, node.body, node.body.statements);
    this.hoistVars(node.body, scope);
    this.predeclareStatementList(scope, node.body.statements);
    for (const statement of node.body.statements) this.walkStatement(statement, scope);
  },

  buildForScope(
    this: ScopeResolver,
    node: ts.ForStatement | ts.ForOfStatement | ts.ForInStatement,
    parent: ScopeNode,
  ): void {
    const scope = this.createScope('for', this.spanOfNode(node), node, parent, false);
    const initializer = node.initializer;
    if (initializer !== undefined && ts.isVariableDeclarationList(initializer)) {
      if (!isVarDeclarationList(initializer)) {
        const kind = lexicalKindOf(initializer);
        for (const declaration of initializer.declarations) {
          this.declarePattern(scope, declaration.name, kind, true, null);
        }
      }
      for (const declaration of initializer.declarations) {
        this.walkExpression(scope, declaration.initializer);
        this.walkBindingNameExpressions(scope, declaration.name);
      }
    } else if (initializer !== undefined) {
      this.walkExpression(scope, initializer);
    }
    if (ts.isForStatement(node)) {
      this.walkExpression(scope, node.condition);
      this.walkExpression(scope, node.incrementor);
      this.walkEmbeddedStatement(node.statement, scope);
      return;
    }
    // For-of / for-in: the RHS is evaluated in the ENCLOSING scope, before the
    // per-iteration environment exists. Exclude it so `scopeAt` stays correct.
    const right = node.expression;
    scope.exclude.push({ start: right.getStart(this.sf), end: right.getEnd() });
    this.walkExpression(parent, right);
    this.walkEmbeddedStatement(node.statement, scope);
  },

  buildSwitchScope(this: ScopeResolver, node: ts.SwitchStatement, parent: ScopeNode): void {
    const caseBlock = node.caseBlock;
    const start = caseBlock.getStart(this.sf);
    const scope = this.createScope(
      'switch',
      this.spanOfRange(start, node.getEnd()),
      node,
      parent,
      false,
    );
    // The discriminant runs in the enclosing scope; the scope starts at `{`.
    this.walkExpression(parent, node.expression);
    for (const clause of caseBlock.clauses) {
      if (ts.isCaseClause(clause)) this.walkExpression(scope, clause.expression);
      clause.statements.forEach((statement, index) => {
        this.predeclareStatement(scope, statement, { statementIndex: index, declaratorIndex: 0 });
      });
    }
    for (const clause of caseBlock.clauses) {
      for (const statement of clause.statements) this.walkStatement(statement, scope);
    }
  },

  buildCatchScope(this: ScopeResolver, node: ts.CatchClause, parent: ScopeNode): void {
    const scope = this.createScope('catch', this.spanOfNode(node), node, parent, false);
    if (node.variableDeclaration !== undefined) {
      this.declarePattern(scope, node.variableDeclaration.name, 'catch', true, null);
      this.walkBindingNameExpressions(scope, node.variableDeclaration.name);
    }
    this.buildBlock(node.block, scope);
  },

  buildClassScope(
    this: ScopeResolver,
    node: ts.ClassDeclaration | ts.ClassExpression,
    parent: ScopeNode,
  ): void {
    // `extends` and decorators are evaluated in the ENCLOSING scope; the inner
    // class-name binding is not in scope for them (§4).
    for (const decorator of ts.getDecorators(node) ?? []) {
      this.walkExpression(parent, decorator.expression);
    }
    for (const clause of node.heritageClauses ?? []) {
      for (const type of clause.types) this.walkExpression(parent, type.expression);
    }
    // The class scope starts at the `{` so the heritage stays outside it.
    const start = node.members.pos;
    const scope = this.createScope(
      'class',
      this.spanOfRange(start, node.getEnd()),
      node,
      parent,
      false,
    );
    if (node.name !== undefined) {
      this.declareBinding(scope, node.name.text, 'class-name', node.name, true, null, null);
    }
    for (const member of node.members) {
      if (ts.isPropertyDeclaration(member)) {
        for (const decorator of ts.getDecorators(member) ?? []) {
          this.walkExpression(scope, decorator.expression);
        }
        this.walkExpression(scope, member.initializer);
        continue;
      }
      if (ts.isClassStaticBlockDeclaration(member)) {
        this.buildStaticBlockScope(member, scope);
        continue;
      }
      if (
        ts.isMethodDeclaration(member) ||
        ts.isConstructorDeclaration(member) ||
        ts.isGetAccessorDeclaration(member) ||
        ts.isSetAccessorDeclaration(member)
      ) {
        this.buildFunctionScope(member, scope);
      }
      // Index signatures and `;` class elements carry no runtime scope content.
    }
  },

  /** Build scopes for function/class expressions nested anywhere in an expression. */
  walkExpression(this: ScopeResolver, scope: ScopeNode, node: ts.Node | undefined): void {
    if (node === undefined) return;
    if (isScopeFunctionNode(node)) {
      this.buildFunctionScope(node, scope);
      return;
    }
    if (ts.isClassExpression(node)) {
      this.buildClassScope(node, scope);
      return;
    }
    ts.forEachChild(node, (child) => {
      if (!ts.isPartOfTypeNode(child)) this.walkExpression(scope, child);
    });
  },

  /** Build scopes for expressions embedded in binding patterns (defaults). */
  walkBindingNameExpressions(this: ScopeResolver, scope: ScopeNode, name: ts.BindingName): void {
    if (ts.isIdentifier(name)) return;
    if (ts.isObjectBindingPattern(name)) {
      for (const element of name.elements) {
        if (element.propertyName !== undefined && ts.isComputedPropertyName(element.propertyName)) {
          this.walkExpression(scope, element.propertyName.expression);
        }
        this.walkBindingNameExpressions(scope, element.name);
        this.walkExpression(scope, element.initializer);
      }
      return;
    }
    if (ts.isArrayBindingPattern(name)) {
      for (const element of name.elements) {
        if (ts.isOmittedExpression(element)) continue;
        this.walkBindingNameExpressions(scope, element.name);
        this.walkExpression(scope, element.initializer);
      }
    }
  },

  // ── Local value classification (§6.1 chain) ──────────────────────────────

  classifyInitializer(
    this: ScopeResolver,
    binding: MutableBinding,
    initializer: ts.Expression | undefined,
  ): void {
    if (initializer === undefined) return;
    if (binding.origin.form !== 'local') return; // imports and prop-param are fixed
    const value = unwrapExpression(initializer);
    if (ts.isCallExpression(value)) {
      const answer = this.classifyFactoryCall(value);
      if (answer.kind === 'classified') {
        binding.value = answer.call;
        binding.classifiedBy = 'host-classifier';
        return;
      }
      if (answer.kind === 'unanswered') {
        // `unanswered` means "module-bound, but this callee is not one of the
        // host's factories". When the host DOES classify the callee as an
        // ordinary value (`plain`), the call is an ordinary call and its result
        // is an ordinary value — `unknown` would refuse every local snapshot of
        // a shared module helper (`const chrome = readingChromeStrings(props.locale)`),
        // which is exactly the shape a derived node then reads.
        const callee = unwrapExpression(value.expression);
        if (ts.isIdentifier(callee)) {
          const target = this.lookupAuthored(this.scopeAt(callee.getStart(this.sf)), callee.text);
          const calleeValue =
            target?.importInfo == null
              ? undefined
              : this.options.importClassifier?.classifyValue(
                  target.importInfo.specifier,
                  target.importInfo.importedName,
                );
          // A callee the host classified as an ordinary VALUE (`role === 'value'`)
          // is an ordinary function too: its call result is an ordinary value.
          // `classifyValue` deliberately answers `undefined` for the lane's own
          // factory specifiers, so the role is the other half of the same fact.
          if (calleeValue === 'plain' || target?.role === 'value') {
            binding.value = 'plain';
            binding.classifiedBy = 'host-classifier';
            return;
          }
        }
        binding.value = 'unknown';
        binding.classifiedBy = 'unresolved';
        return;
      }
    }
    if (ts.isIdentifier(value)) {
      const target = this.lookupAuthored(this.scopeAt(value.getStart(this.sf)), value.text);
      if (target !== undefined) {
        // A18-06 / #1820: a destructured props member read is a VALUE read of
        // the live record, so `const initial = count` is the documented setup
        // SNAPSHOT (plain), never an alias of a reactive binding. The named
        // spelling (`const initial = props.count`) classifies as plain for the
        // same reason: only a direct reactive-BINDING alias (`const s = sig`)
        // copies the kind.
        if (target.origin.form === 'prop-param-member') {
          binding.value = 'plain';
          binding.classifiedBy = 'syntax';
          return;
        }
        binding.value = target.value;
        binding.classifiedBy = target.classifiedBy;
        // `const s = signal` keeps the import provenance so `s(0)` can still
        // be classified; the alias itself is still an ordinary local value.
        if (target.importInfo !== null) binding.importInfo = target.importInfo;
        if (target.role !== null) binding.role = target.role;
      }
    }
  },

  /**
   * §6.1: `classifySymbol` → `classifyCall` for a direct import;
   * `classifyMember` → `classifyCall` for a namespace member. Nothing is ever
   * inferred from an identifier spelling.
   */
  classifyFactoryCall(this: ScopeResolver, call: ts.CallExpression): CallKindAnswer {
    const classifier = this.options.importClassifier;
    const callee = unwrapExpression(call.expression);
    if (ts.isIdentifier(callee)) {
      const target = this.lookupAuthored(this.scopeAt(callee.getStart(this.sf)), callee.text);
      if (target === undefined || target.importInfo === null) {
        return { kind: 'unclassified' };
      }
      if (target.role !== 'factory') return { kind: 'unanswered' };
      const result = classifier?.classifyCall(
        target.importInfo.specifier,
        target.importInfo.importedName,
      );
      if (result === undefined) return { kind: 'unanswered' };
      return { kind: 'classified', call: result.call };
    }
    if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
      const object = callee.expression;
      const target = this.lookupAuthored(this.scopeAt(object.getStart(this.sf)), object.text);
      if (target === undefined || target.importInfo === null) {
        return { kind: 'unclassified' };
      }
      if (target.importInfo.form !== 'namespace') return { kind: 'unanswered' };
      const member = callee.name.text;
      const memberRole = classifier?.classifyMember?.(target.importInfo.specifier, member);
      if (memberRole !== 'factory') return { kind: 'unanswered' };
      const result = classifier?.classifyCall(target.importInfo.specifier, member);
      if (result === undefined) return { kind: 'unanswered' };
      return { kind: 'classified', call: result.call };
    }
    return { kind: 'unclassified' };
  },
};

export type StatementWalkMethods = typeof statementWalkMethods;

/**
 * The resolver declaration pass: imports, var hoisting and the predeclaration walk.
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
import {
  isScopeFunctionNode,
  lexicalKindOf,
  isVarDeclarationList,
  type DeclarationSlot,
  type ImportInfo,
  type ScopeNode,
  type SymbolRole,
} from './scope-resolution-contract.ts';
import type { ScopeResolver } from './scope-resolution-core.ts';

export const declarationMethods = {
  // ── Imports (§6) ─────────────────────────────────────────────────────────

  declareImports(this: ScopeResolver): void {
    for (const statement of this.sf.statements) {
      if (!ts.isImportDeclaration(statement)) continue;
      if (!ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const specifier = statement.moduleSpecifier.text;
      const clause = statement.importClause;
      if (clause === undefined) continue;
      const clauseTypeOnly = clause.isTypeOnly ?? false;
      if (clause.name !== undefined) {
        this.declareImportName(clause.name, specifier, null, 'default', clauseTypeOnly);
      }
      const bindings = clause.namedBindings;
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          this.declareImportName(
            element.name,
            specifier,
            element.propertyName?.text ?? element.name.text,
            'named',
            clauseTypeOnly || (element.isTypeOnly ?? false),
          );
        }
      } else if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        this.declareImportName(bindings.name, specifier, null, 'namespace', clauseTypeOnly);
      }
    }
  },

  declareImportName(
    this: ScopeResolver,
    local: ts.Identifier,
    specifier: string,
    importedName: string | null,
    form: ImportInfo['form'],
    typeOnly: boolean,
  ): void {
    const importInfo: ImportInfo = { specifier, importedName, form, typeOnly };
    const binding = this.declareBinding(
      this.moduleScope,
      local.text,
      'import',
      local,
      true,
      null,
      importInfo,
    );
    binding.origin = { form: 'import', specifier, importedName };
    binding.importInfo = importInfo;

    const classifier = this.options.importClassifier;
    const role: SymbolRole | undefined = typeOnly
      ? 'type'
      : classifier?.classifySymbol(specifier, importedName);
    const hostValue = typeOnly ? undefined : classifier?.classifyValue(specifier, importedName);
    if (typeOnly) {
      binding.value = 'unknown';
      binding.classifiedBy = 'syntax';
      binding.role = 'type';
      return;
    }
    if (hostValue !== undefined) {
      binding.value = hostValue;
      binding.classifiedBy = 'host-classifier';
    } else if (role === 'factory' || role === 'namespace') {
      // A factory or a namespace is an ordinary callable/object value; it is
      // NOT the reactive value the factory produces (§6 table row 1).
      binding.value = 'plain';
      binding.classifiedBy = 'host-classifier';
    } else if (role === 'type') {
      binding.value = 'unknown';
      binding.classifiedBy = 'host-classifier';
    } else {
      binding.value = 'unknown';
      binding.classifiedBy = role === undefined ? 'unresolved' : 'host-classifier';
    }
    binding.role = role ?? (hostValue !== undefined ? 'value' : null);
  },

  // ── var hoisting / statement pre-declaration ─────────────────────────────

  /** Declare every `var` declaration of a function/module body in its var scope. */
  hoistVars(this: ScopeResolver, root: ts.Node, target: ScopeNode): void {
    const visit = (node: ts.Node): void => {
      if (isScopeFunctionNode(node) || ts.isClassLike(node)) return;
      if (ts.isVariableDeclarationList(node)) {
        if (isVarDeclarationList(node)) {
          for (const declaration of node.declarations) {
            this.declarePattern(target, declaration.name, 'var', false, null);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(root);
  },

  predeclareStatementList(
    this: ScopeResolver,
    scope: ScopeNode,
    statements: readonly ts.Statement[],
  ): void {
    statements.forEach((statement, index) => {
      this.predeclareStatement(scope, statement, { statementIndex: index, declaratorIndex: 0 });
    });
  },

  predeclareStatement(
    this: ScopeResolver,
    scope: ScopeNode,
    statement: ts.Statement,
    slot: DeclarationSlot,
  ): void {
    if (ts.isFunctionDeclaration(statement)) {
      if (statement.name !== undefined) {
        this.declareBinding(
          scope,
          statement.name.text,
          'function',
          statement.name,
          statement.body !== undefined,
          slot,
          null,
        );
      }
      return;
    }
    if (ts.isClassDeclaration(statement)) {
      if (statement.name !== undefined) {
        this.declareBinding(scope, statement.name.text, 'class', statement.name, true, slot, null);
      }
      return;
    }
    if (ts.isVariableStatement(statement)) {
      const list = statement.declarationList;
      if (isVarDeclarationList(list)) return; // hoisted by hoistVars
      const kind = lexicalKindOf(list);
      list.declarations.forEach((declaration, index) => {
        this.declarePattern(scope, declaration.name, kind, declaration.initializer !== undefined, {
          statementIndex: slot.statementIndex,
          declaratorIndex: index,
        });
      });
      return;
    }
    // Enum and namespace declarations merge in the same name space and carry
    // runtime objects the function-component model does not admit; both fail
    // closed with the ONE unsupported-declaration finding.
    if (ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement)) {
      this.report(
        'OEIR_UNSUPPORTED_DECLARATION',
        'namespace/enum merging is outside the function-component model; fail closed',
        statement,
      );
      return;
    }
    if (ts.isImportEqualsDeclaration(statement)) {
      this.report(
        'OEIR_UNSUPPORTED_DECLARATION',
        'import-equals is outside the function-component model; fail closed',
        statement,
      );
      return;
    }
    if (ts.isExportAssignment(statement) && statement.isExportEquals) {
      this.report(
        'OEIR_UNSUPPORTED_DECLARATION',
        'export-equals is outside the function-component model; fail closed',
        statement,
      );
    }
  },
};

export type DeclarationMethods = typeof declarationMethods;

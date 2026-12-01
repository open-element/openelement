/**
 * TSX → Semantic IR, spike scope (Alpha16a M02).
 *
 * This builder reads the TypeScript AST **only to walk the authored shape**. It
 * does not lower, transform, evaluate or re-emit anything, and it produces no
 * runtime artifact. Expressions leave this module as authored source slices
 * with a span and a resolved read list (see `types.ts`).
 *
 * The admitted grammar is intentionally tiny — exactly enough for the five
 * approved worked examples. Anything else fails with a coded diagnostic instead
 * of being silently ignored: a feasibility spike is only meaningful if its
 * negative cases are explicit.
 *
 * The file-family helpers are cohesive siblings (Alpha18 wave 5) and this entry
 * keeps `buildSemanticIr`: the module/component prologue plus the two passes it
 * orchestrates.
 */

import ts from 'typescript';
import { typescriptParser } from '../semantic-core/parse-module.ts';
import type { IrBuildResult, IrComponent, IrDiagnostic, IrResource } from './types.ts';
import { type BuildState, error, fallbackSpan, nextOwner, spanOf } from './build-state.ts';
import { unwrap } from './build-expressions.ts';
import { branchNodes } from './build-nodes.ts';
import { buildResource } from './build-resources.ts';

/** Resolve the component to build: a function declaration or an arrow binding. */
function findComponent(state: BuildState): {
  body: ts.ConciseBody;
  parameters: ts.NodeArray<ts.ParameterDeclaration>;
  name: string;
  node: ts.Node;
} | null {
  for (const statement of state.sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name && statement.body) {
      return {
        body: statement.body,
        parameters: statement.parameters,
        name: statement.name.text,
        node: statement,
      };
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) continue;
        const initializer = unwrap(declaration.initializer);
        if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) {
          return {
            body: initializer.body,
            parameters: initializer.parameters,
            name: declaration.name.text,
            node: statement,
          };
        }
      }
    }
  }
  return null;
}

/** Build IR for one authored module containing exactly one component. */
export function buildSemanticIr(source: string, file: string): IrBuildResult {
  const parsed = typescriptParser.parseModule(source, file);
  const sf = parsed.sourceFile;
  const diagnostics: IrDiagnostic[] = [];

  if (parsed.syntaxDiagnostics.length > 0) {
    return {
      component: null,
      diagnostics: parsed.syntaxDiagnostics.map((diagnostic) => ({
        severity: 'error' as const,
        code: 'OEIR_SYNTAX',
        message: ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
        span: fallbackSpan(file),
        origin: 'module',
      })),
    };
  }

  const componentId = `${file}#component`;
  const state: BuildState = {
    file,
    source,
    sourceFile: sf,
    diagnostics,
    scope: { bindings: new Map() },
    componentId,
    propsParam: null,
    recipes: [],
    owners: [],
    recipeNames: new Map(),
    nodeCounter: 0,
    ownerCounter: 0,
  };

  const found = findComponent(state);
  if (found === null) {
    diagnostics.push({
      severity: 'error',
      code: 'OEIR_COMPONENT_MISSING',
      message: 'no function component found (expected a function declaration or arrow binding)',
      span: fallbackSpan(file),
      origin: 'module',
    });
    return { component: null, diagnostics };
  }

  const propsParameter = found.parameters[0];
  if (found.parameters.length > 1) {
    error(state, 'OEIR_PROPS_ARITY', 'a component takes at most one props parameter', found.node);
  }
  if (propsParameter !== undefined) {
    if (!ts.isIdentifier(propsParameter.name)) {
      error(
        state,
        'OEIR_PROPS_PATTERN',
        'the props parameter must be a plain identifier',
        propsParameter,
      );
    } else {
      state.propsParam = propsParameter.name.text;
      state.scope.bindings.set(propsParameter.name.text, 'prop');
    }
  }

  const componentOwner = nextOwner(state, null, 'component');
  const resources: IrResource[] = [];
  let returnExpression: ts.Expression | null = null;

  if (ts.isBlock(found.body)) {
    for (const statement of found.body.statements) {
      if (ts.isReturnStatement(statement)) {
        if (returnExpression !== null) {
          error(
            state,
            'OEIR_MULTIPLE_RETURNS',
            'a component has exactly one return in the M02 spike',
            statement,
          );
        }
        returnExpression = statement.expression ?? null;
        if (returnExpression === null) {
          error(state, 'OEIR_EMPTY_RETURN', 'the return must produce JSX', statement);
        }
        continue;
      }
      if (!ts.isVariableStatement(statement)) {
        error(
          state,
          'OEIR_STATEMENT_UNSUPPORTED',
          `statement kind '${ts.SyntaxKind[statement.kind]}' is outside the M02 spike grammar`,
          statement,
        );
        continue;
      }
      for (const declaration of statement.declarationList.declarations) {
        const resource = buildResource(state, declaration);
        if (resource !== null) resources.push(resource);
      }
    }
  } else {
    returnExpression = found.body;
  }

  const roots =
    returnExpression === null ? [] : branchNodes(state, returnExpression, `${componentId}/root`);

  const rendersNothing =
    roots.length === 0 ||
    roots.every((root) => root.kind === 'fragment' && root.children.length === 0);
  if (rendersNothing) {
    diagnostics.push({
      severity: 'warning',
      code: 'OEIR_EMPTY_OUTPUT',
      message: 'the component produces no output (empty root)',
      span: fallbackSpan(file),
      origin: 'module',
    });
  }

  const component: IrComponent = {
    kind: 'component',
    id: componentId,
    name: found.name,
    file,
    propsParam: state.propsParam,
    resources,
    recipes: state.recipes,
    owners: state.owners,
    roots,
    owner: componentOwner,
    span: spanOf(sf, file, found.node),
  };

  return { component, diagnostics };
}

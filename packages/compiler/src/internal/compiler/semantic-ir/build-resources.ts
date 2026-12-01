/**
 * The M02 spike's `const` declaration classification: reactive resources,
 * reusable-JSX recipes and ordinary locals.
 *
 * Split out of `build.ts` (Alpha18 wave 5) as a verbatim move.
 */

import ts from 'typescript';
import type { IrRecipe, IrResource, IrResourceKind } from './types.ts';
import { type BuildState, error, spanOf } from './build-state.ts';
import { buildExpression, unwrap } from './build-expressions.ts';
import { buildChild } from './build-nodes.ts';

/** Classify one `const` declaration into a resource or a recipe. */
export function buildResource(
  state: BuildState,
  declaration: ts.VariableDeclaration,
): IrResource | null {
  if (!ts.isIdentifier(declaration.name)) {
    error(
      state,
      'OEIR_DECLARATION_PATTERN',
      'only plain identifier declarations are admitted',
      declaration,
    );
    return null;
  }
  const name = declaration.name.text;
  const initializer = declaration.initializer;
  if (initializer === undefined) {
    error(
      state,
      'OEIR_DECLARATION_NO_INITIALIZER',
      'a declaration needs an initializer',
      declaration,
    );
    return null;
  }
  const value = unwrap(initializer);

  // `signal(...)` / `computed(...)` are ordinary calls whose callee name matters.
  if (ts.isCallExpression(value) && ts.isIdentifier(value.expression)) {
    const callee = value.expression.text;
    if (callee === 'signal' || callee === 'computed') {
      const kind: IrResourceKind = callee;
      state.scope.bindings.set(name, kind);
      return {
        name,
        kind,
        expression: buildExpression(
          state,
          value.arguments[0] ?? value,
          kind === 'computed' ? 'computed' : 'local',
        ),
        span: spanOf(state.sourceFile, state.file, declaration),
      };
    }
  }

  // `const c = <Counter />` in value position → a reusable insertion recipe.
  if (ts.isJsxElement(value) || ts.isJsxSelfClosingElement(value) || ts.isJsxFragment(value)) {
    const built = buildChild(state, value, `${state.componentId}/recipe:${name}`);
    if (built === null) return null;
    if (built.kind !== 'element' && built.kind !== 'component-ref') {
      error(
        state,
        'OEIR_RECIPE_TARGET_UNSUPPORTED',
        'a JSX value in value position must be an element or a component reference',
        declaration,
      );
      return null;
    }
    const recipe: IrRecipe = {
      kind: 'recipe',
      id: `${state.componentId}/recipe:${name}`,
      target: built,
      span: spanOf(state.sourceFile, state.file, declaration),
    };
    state.recipes.push(recipe);
    state.recipeNames.set(name, recipe.id);
    state.scope.bindings.set(name, 'local');
    return null;
  }

  // Everything else is an ordinary local: a snapshot evaluated where it appears.
  state.scope.bindings.set(name, 'local');
  return {
    name,
    kind: 'local',
    expression: buildExpression(state, value, 'local'),
    span: spanOf(state.sourceFile, state.file, declaration),
  };
}

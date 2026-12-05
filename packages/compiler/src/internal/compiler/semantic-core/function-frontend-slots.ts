/**
 * The function frontend SLOT walk: one `{...}` child slot lowered as a
 * projection, an insertion site, a tracked registry choice, a list, a
 * condition or dynamic text.
 *
 * Split out of `function-frontend-nodes.ts` (Alpha19 file-size lane); every
 * body below is the original builder's method text moved verbatim. The methods
 * live in a receiver-typed method table that `function-frontend-nodes.ts`
 * merges into the ONE `nodeMethods` table `function-frontend-builder.ts`
 * installs on the builder prototype, so this module stays a DAG leaf that
 * imports only the type of the shared receiver.
 */

import ts from 'typescript';
import { isTextRead } from './component-text-grammar.ts';
import { spanOf, unwrap } from './component-body-grammar.ts';
import { GUARD_FALLTHROUGH } from './function-model.ts';
import type { TrackedRegistryChoice } from './component-registry.ts';
import type { FunctionModelNode } from './function-model.ts';
import type { FunctionFrontendBuilder } from './function-frontend-builder.ts';

function buildTrackedRegistry(
  builder: FunctionFrontendBuilder,
  choice: TrackedRegistryChoice,
): FunctionModelNode | null {
  const { jsx, targets } = choice;
  const opening = ts.isJsxElement(jsx) ? jsx.openingElement : jsx;
  const firstArm = GUARD_FALLTHROUGH + 1;
  const test = builder.expression(choice.key, builder.currentEntryMode(), {
    componentRegistry: choice.entries.map(([key, arm]) => [key, arm + firstArm]),
  });
  const ref = builder.buildComponentRef(jsx, opening, targets[0]!, false);
  if (test === null || ref === null) return null;
  // Statement guards use positive selectors. This registry's authored site
  // uniquely identifies its separate cached selection within the same body.
  const selector = -1 - ref.span.start;
  let branch: FunctionModelNode = { ...ref, name: targets.at(-1)! };
  for (let arm = targets.length - 2; arm >= 0; arm -= 1) {
    branch = {
      kind: 'condition',
      test,
      componentCase: arm,
      guardMatch: { selector, arm: arm + firstArm },
      consequent: [{ ...ref, name: targets[arm]! }],
      alternate: [branch],
      span: ref.span,
    };
  }
  return {
    kind: 'condition',
    test,
    guardSelection: { selector, steps: [], registryLookup: true },
    consequent: [branch],
    alternate: null,
    span: ref.span,
  };
}

function isAndExpression(node: ts.Node): boolean {
  return (
    ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  );
}

/**
 * A19-01 — a conditional whose every arm produces TEXT, so the whole ternary is
 * one ordinary expression in the escaped text channel. `null`, `undefined` and
 * every JSX arm keep the branch grammar (and its fail-closed refusal).
 */
function isTextValuedConditional(node: ts.ConditionalExpression): boolean {
  const arm = (expression: ts.Expression): boolean => {
    const value = unwrap(expression);
    if (ts.isConditionalExpression(value)) return isTextValuedConditional(value);
    return ts.isStringLiteralLike(value) || ts.isNumericLiteral(value) || isTextRead(value);
  };
  return arm(node.whenTrue) && arm(node.whenFalse);
}

export const slotMethods = {
  /** One `{...}` child slot: projection, insertion, condition, list or text. */
  buildSlot(this: FunctionFrontendBuilder, expression: ts.Expression): FunctionModelNode | null {
    const value = unwrap(expression);
    const propsParam = this.currentPropsParam;
    if (
      propsParam !== null &&
      ts.isPropertyAccessExpression(value) &&
      ts.isIdentifier(value.expression) &&
      value.expression.text === propsParam &&
      value.name.text === 'children'
    ) {
      return { kind: 'children-projection', span: spanOf(this.sourceFile, value) };
    }
    if (ts.isIdentifier(value)) {
      // A component-scope local bound to a direct JSX initializer is a reusable
      // JSX value: every `{name}` slot is an insertion site for its recipe
      // (M06b1a-2). An enclosing list-mapper parameter with the same name
      // shadows the component local inside its template.
      const recipeId = this.entryParameters.includes(value.text)
        ? undefined
        : this.localRecipeNames.get(value.text);
      if (recipeId !== undefined) {
        return { kind: 'insertion-site', recipeId, span: spanOf(this.sourceFile, value) };
      }
    }
    const registry = ts.isExpression(value) ? this.registries.trackedChoices.get(value) : undefined;
    if (registry !== undefined) return buildTrackedRegistry(this, registry);
    const list = this.tryBuildList(value);
    if (list !== null) return list;
    // A19-01: a conditional whose EVERY arm is a text value (`{ok ? "yes" : "no"}`)
    // is one ordinary expression in the escaped text channel, exactly like the
    // `{props.label ?? "x"}` and `{format(props.label)}` spellings. It is lowered
    // as ONE dynamic-text slot instead of a branch pair, so the branch grammar
    // keeps refusing an arm that is neither JSX nor nullish.
    if (ts.isConditionalExpression(value) && isTextValuedConditional(value)) {
      const text = this.expression(value, this.currentEntryMode());
      if (text === null) return null;
      return { kind: 'dynamic-text', expression: text, span: spanOf(this.sourceFile, value) };
    }
    if (ts.isConditionalExpression(value) || isAndExpression(value)) {
      const conditional = value as ts.ConditionalExpression | ts.BinaryExpression;
      const test = ts.isConditionalExpression(conditional)
        ? conditional.condition
        : conditional.left;
      const consequent = ts.isConditionalExpression(conditional)
        ? conditional.whenTrue
        : conditional.right;
      const alternate = ts.isConditionalExpression(conditional) ? conditional.whenFalse : undefined;
      const testRef = this.expression(test, 'inline');
      if (testRef === null) return null;
      return {
        kind: 'condition',
        test: testRef,
        consequent: this.buildBranch(consequent),
        alternate: alternate === undefined ? null : this.buildBranch(alternate),
        span: spanOf(this.sourceFile, conditional),
      };
    }
    const dynamic = this.expression(value, this.currentEntryMode());
    if (dynamic === null) return null;
    return { kind: 'dynamic-text', expression: dynamic, span: spanOf(this.sourceFile, value) };
  },
};

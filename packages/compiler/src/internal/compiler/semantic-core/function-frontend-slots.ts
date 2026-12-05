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
import {
  isEmptyBranchArm,
  isAndExpression,
  isScalarArm,
  isScalarValuedConditional,
} from './conditional-arm-grammar.ts';
import { spanOf, unwrap } from './component-body-grammar.ts';
import { GUARD_FALLTHROUGH } from './function-model.ts';
import type { TrackedRegistryChoice } from './component-registry.ts';
import type { FunctionModelCondition, FunctionModelNode } from './function-model.ts';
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

/**
 * The condition node a slot's top-level ternary or `&&` lowers to, or `null`
 * when the test does not lower. `value` is the unwrapped expression.
 */
function lowerSlotCondition(
  builder: FunctionFrontendBuilder,
  value: ts.Node,
): FunctionModelCondition | null {
  const conditional = value as ts.ConditionalExpression | ts.BinaryExpression;
  const ternary = ts.isConditionalExpression(conditional);
  const test = ternary ? conditional.condition : conditional.left;
  const consequent = ternary ? conditional.whenTrue : conditional.right;
  const alternate = ternary ? conditional.whenFalse : undefined;
  const testRef = builder.expression(test, 'inline');
  if (testRef === null) return null;
  // Only a ternary takes the scalar-aware arms: `a && b` keeps the branch
  // grammar it has always had.
  const arm = (node: ts.Expression): readonly FunctionModelNode[] =>
    ternary ? buildConditionalArm(builder, node) : builder.buildBranch(node);
  return {
    kind: 'condition',
    test: testRef,
    consequent: arm(consequent),
    alternate: alternate === undefined ? null : arm(alternate),
    span: spanOf(builder.sourceFile, conditional),
  };
}

/**
 * A19-01 / boolreq — one arm of a MIXED conditional in child position.
 *
 * A structural arm keeps the existing node model (`buildBranch`), and so does an
 * EMPTY-arm spelling (`null`, `undefined`, `false`). Every other scalar arm
 * takes the dynamic-text path, so `{c ? "yes" : <b>no</b>}` renders each side
 * through its own channel. Anything that is neither stays with `buildBranch`,
 * which keeps refusing it fail-closed.
 */
function buildConditionalArm(
  builder: FunctionFrontendBuilder,
  node: ts.Expression,
): readonly FunctionModelNode[] {
  const value = unwrap(node);
  // A nested conditional with a structural arm, or a nested `&&`, is the same
  // condition node the slot top level builds.
  if (
    isAndExpression(value) ||
    (ts.isConditionalExpression(value) && !isScalarValuedConditional(value))
  ) {
    const nested = lowerSlotCondition(builder, value);
    return nested === null ? [] : [nested];
  }
  if (isEmptyBranchArm(unwrap(node)) || !isScalarArm(node)) return builder.buildBranch(node);
  const text = builder.expression(node, builder.currentEntryMode());
  return text === null
    ? []
    : [{ kind: 'dynamic-text', expression: text, span: spanOf(builder.sourceFile, node) }];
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
    // A19-01 / boolreq: a conditional whose EVERY arm is a scalar
    // (`{ok ? "yes" : null}`, `{ok ? true : false}`, `{ok ? 0 : ""}`) is one
    // ordinary expression in the escaped text channel, exactly like the
    // `{props.label ?? "x"}` and `{format(props.label)}` spellings. It is lowered
    // as ONE dynamic-text slot instead of a branch pair. A conditional with a
    // STRUCTURAL arm keeps the branch pair, whose arms each pick their own path.
    if (ts.isConditionalExpression(value) && isScalarValuedConditional(value)) {
      const text = this.expression(value, this.currentEntryMode());
      if (text === null) return null;
      return { kind: 'dynamic-text', expression: text, span: spanOf(this.sourceFile, value) };
    }
    if (ts.isConditionalExpression(value) || isAndExpression(value)) {
      return lowerSlotCondition(this, value);
    }
    const dynamic = this.expression(value, this.currentEntryMode());
    if (dynamic === null) return null;
    return { kind: 'dynamic-text', expression: dynamic, span: spanOf(this.sourceFile, value) };
  },
};

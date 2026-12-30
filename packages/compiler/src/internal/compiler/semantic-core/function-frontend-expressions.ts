/** Expression lowering and JSX recipe identity for the function frontend. */

import ts from 'typescript';
import type { LowerExpressionOptions } from './expression-registry.ts';
import { eventFunction, isAsyncEventValue } from './async-event-handlers.ts';
import { CODES, unwrap } from './component-body-grammar.ts';
import { fromRefusal, lifecycleIntrinsicImport } from './function-frontend-support.ts';
import type { FunctionExpressionRef, FunctionModelFragment } from './function-model.ts';
import type { EvaluationMode } from './scope-resolution.ts';
import type { FunctionFrontendBuilder } from './function-frontend-builder.ts';

export const RECIPE_REFERENCE_CALLEE = '__oe_recipe_ref';

// Walk the value once. Nested JSX is lowered separately as a recipe.
// Keep diagnostic priority independent of source order: children, ref call, handle.
function expressionReads(
  builder: FunctionFrontendBuilder,
  node: ts.Node,
  checkHandles: boolean,
): {
  children: boolean;
  misplacedRef: ts.CallExpression | null;
  handle: string | null;
} {
  const props = builder.currentPropsParam;
  let misplacedRef: ts.CallExpression | null = null;
  let handle: string | null = null;
  function visit(current: ts.Node): boolean {
    if (
      ts.isJsxElement(current) ||
      ts.isJsxSelfClosingElement(current) ||
      ts.isJsxFragment(current)
    )
      return false;
    if (
      props !== null &&
      ts.isPropertyAccessExpression(current) &&
      ts.isIdentifier(current.expression) &&
      current.expression.text === props &&
      current.name.text === 'children'
    )
      return true;
    if (
      misplacedRef === null &&
      ts.isCallExpression(current) &&
      builder.refIntrinsicImport(current) !== null
    ) {
      misplacedRef = current;
    }
    if (
      checkHandles &&
      handle === null &&
      ts.isIdentifier(current) &&
      builder.refHandleNames.has(current.text) &&
      builder.resolved.resolveIdentifier(current)?.origin.form === 'local'
    ) {
      handle = current.text;
    }
    return ts.forEachChild(current, visit) ?? false;
  }
  const children = visit(node);
  return { children, misplacedRef, handle };
}

export const expressionMethods = {
  // ── recipe identity ────────────────────────────────────────────────────

  recipeReference(
    this: FunctionFrontendBuilder,
    jsx: ts.Node,
  ): { callee: string; id: string } | undefined {
    const id = this.ensureRecipeId(jsx);
    return id === undefined ? undefined : { callee: RECIPE_REFERENCE_CALLEE, id };
  },

  ensureRecipeId(this: FunctionFrontendBuilder, jsx: ts.Node): string | undefined {
    const existing = this.recipeIds.get(jsx);
    if (existing !== undefined) return existing;
    const target = unwrap(jsx);
    if (!ts.isJsxElement(target) && !ts.isJsxSelfClosingElement(target)) {
      this.fail(
        jsx,
        CODES.form,
        'a JSX value in an expression must be an element or component reference',
      );
      return undefined;
    }
    const id = `#recipe${this.recipeCounter}`;
    this.recipeCounter += 1;
    this.recipeIds.set(jsx, id);
    this.pendingRecipes.push({ id, jsx: target });
    return id;
  },

  /** Register one component-reference children fragment as a recipe (M06b2a). */
  registerChildrenRecipe(this: FunctionFrontendBuilder, fragment: FunctionModelFragment): string {
    const id = `#children${this.childrenRecipeCounter}`;
    this.childrenRecipeCounter += 1;
    this.pendingRecipes.push({ id, fragment });
    return id;
  },

  // ── expressions ────────────────────────────────────────────────────────

  expression(
    this: FunctionFrontendBuilder,
    node: ts.Node,
    mode: EvaluationMode,
    options: {
      readonly setupCondition?: true;
      readonly event?: true | undefined;
      readonly componentRegistry?: LowerExpressionOptions['componentRegistry'];
    } = {},
  ): FunctionExpressionRef | null {
    // `props.children` is a recipe projection channel (JSX value model §4.4), not
    // a readable value: only the direct child slot `{props.children}` is
    // admitted (buildSlot -> children-projection). Any expression that reads it
    // stays refused — `String(props.children)`, `title={props.children}` and a
    // `props.children && …` test would otherwise pass the opaque recipe object
    // to a value consumer. JSX subtrees are skipped: they are replaced by recipe
    // references, and their own child slots are built by the node walk.
    const eventRoot = options.event ? eventFunction(node) : undefined;
    const asyncEvent =
      options.event === true && isAsyncEventValue(node, this.resolved, this.eventBindings);
    const { children, misplacedRef, handle } = expressionReads(
      this,
      node,
      mode !== 'handler' && eventRoot === undefined && !asyncEvent && this.refHandleNames.size > 0,
    );
    if (children) {
      this.fail(
        node,
        CODES.form,
        'props.children is a recipe projection channel: it may only appear as a direct JSX child slot `{props.children}`, never inside an expression value',
      );
      return null;
    }
    // `16b-REF`: `ref(...)` is a DECLARATION form, not a value. An invocation in
    // any other position (`ref={ref(cb)}`, `useThing(ref(cb))`, a return value)
    // would survive into the emitted module as a call to the fail-closed
    // stand-in and then throw at MOUNT — a build defect surfacing as a runtime
    // one. Refuse it at the authored span instead; the legal spelling is
    // `const handle = ref(cb?)` then `ref={handle}`.
    if (misplacedRef !== null) {
      this.fail(
        misplacedRef,
        CODES.form,
        'ref(...) is a COMPILED DECLARATION, not a value: write `const handle = ref(cb?)` and ' +
          'pass `<node ref={handle} />`. A ref(...) call in any other position would erase to ' +
          'nothing and throw outside the compiler pipeline',
      );
      return null;
    }
    // `16b-REF`: a ref handle is an ATTACH/DETACH-ONLY value. Its `current` field
    // is written when the node attaches and cleared when it detaches, and it
    // notifies nothing, so reading it in a value position outside a
    // `handler`-mode expression (a `ref` attribute or an authored callback body)
    // would emit a snapshot that never refreshes — the silently-stale surface
    // class this lane exists to remove. Fail closed at the read, with the
    // authored span, instead of compiling a one-shot write.
    if (handle !== null) {
      this.fail(
        node,
        CODES.form,
        `the ref handle '${handle}' is an attach/detach-only value: 'current' is written when ` +
          'the node attaches and cleared when it detaches, and it notifies nothing. Read it ' +
          'inside a ref attribute `ref={(el) => …}` or a callback body (ref(...) notification, ' +
          'onConnect/onDispose/onPropertyChange/onError, event handler), not in a tracked slot',
      );
      return null;
    }
    const { record, diagnostics } = this.registry.lower(node, mode, {
      ...(eventRoot ? { eventRoot } : {}),
      ...(this.currentPropsRecord === null ? {} : { propsRecord: this.currentPropsRecord }),
      ...(this.currentPropsMemberPaths === null
        ? {}
        : { propsMemberPaths: this.currentPropsMemberPaths }),
      ...(this.currentPropsMemberDefaults === null
        ? {}
        : { propsMemberDefaults: this.currentPropsMemberDefaults }),
      ...(options.setupCondition === undefined ? {} : { setupCondition: options.setupCondition }),
      ...(asyncEvent ? { asyncEvent: true } : {}),
      ...(options.componentRegistry === undefined
        ? {}
        : { componentRegistry: options.componentRegistry }),
    });
    if (record === null) {
      for (const diagnostic of diagnostics) {
        this.diagnostics.push(fromRefusal(diagnostic));
      }
      return null;
    }
    if (record.usesHostElement === true) this.currentComponentUsesHostElement = true;
    return { id: record.id, mode, span: record.authoredSpan };
  },

  /**
   * `16b-REF` — the imported name when `call` invokes a canonical `ref`
   * intrinsic, or `null` when it invokes anything else.
   *
   * Recognized by BINDING PROVENANCE only: the callee must be a value-position
   * identifier whose resolved binding is a named import of one of the
   * {@linkcode LIFECYCLE_INTRINSIC_SPECIFIERS} whose imported name is `ref`.
   * A local shadow, a namespace member, a third subpath or a foreign module's
   * same-named factory is NOT the intrinsic and keeps every existing refusal.
   */
  refIntrinsicImport(this: FunctionFrontendBuilder, call: ts.CallExpression): string | null {
    return lifecycleIntrinsicImport(this, call) === 'ref' ? 'ref' : null;
  },
};

export type ExpressionMethods = typeof expressionMethods;

/**
 * The function frontend expression pass: recipe identity and expression lowering.
 *
 * Split out of `function-frontend.ts` (Alpha18 bigpass-l2); every body below is
 * the original builder's method text moved verbatim. The methods live in a
 * receiver-typed method table that `function-frontend-builder.ts` installs on
 * the ONE builder prototype: the frontend is a single state machine whose
 * passes call each other in both directions (an expression lowers a JSX recipe
 * through the node walk, the node walk lowers slots back through the expression
 * pass), so a table keeps the bodies byte-identical while every module stays a
 * DAG leaf that imports only the type of the shared receiver.
 */

import ts from 'typescript';
import type { LowerExpressionOptions } from './expression-registry.ts';
import { isAsyncEventValue } from './async-event-handlers.ts';
import { CODES, unwrap } from './component-body-grammar.ts';
import { fromRefusal, isLifecycleIntrinsicSpecifier } from './function-frontend-support.ts';
import type { FunctionExpressionRef, FunctionModelFragment } from './function-model.ts';
import type { EvaluationMode } from './scope-resolution.ts';
import type { FunctionFrontendBuilder } from './function-frontend-builder.ts';

export const RECIPE_REFERENCE_CALLEE = '__oe_recipe_ref';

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
      readonly asyncEvent?: true;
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
    if (this.containsPropsChildrenRead(node)) {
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
    const misplacedRef = this.misplacedRefCall(node);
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
    if (mode !== 'handler' && options.asyncEvent !== true) {
      const handle = this.refHandleReadIn(node);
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
    }
    const asyncEvent =
      options.asyncEvent === true ||
      (options.event === true && isAsyncEventValue(node, this.resolved, this.asyncEventBindings));
    const { record, diagnostics } = this.registry.lower(node, mode, {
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
        this.diagnostics.push(fromRefusal(this.sourceFile, diagnostic));
      }
      return null;
    }
    return { id: record.id, mode, span: record.authoredSpan };
  },

  /**
   * `16b-REF` — the first `ref(...)` CALL in this expression that is not the
   * initializer of a ref-handle declaration, or `null`.
   *
   * `buildDeclaration` consumes the declaration's own call before any general
   * lowering, so a call reaching {@linkcode expression} is by definition in a
   * value position. Matching is binding provenance (a namespace member or a
   * different module's `ref` is not the intrinsic), and JSX subtrees are
   * skipped: their attribute positions are lowered by the node walk, whose own
   * `ref` attribute handling is the SUPPORTED way to hand a handle to a node.
   */
  misplacedRefCall(this: FunctionFrontendBuilder, node: ts.Node): ts.Node | null {
    let found: ts.Node | null = null;
    const visit = (current: ts.Node): void => {
      if (found !== null) return;
      if (
        ts.isJsxElement(current) ||
        ts.isJsxSelfClosingElement(current) ||
        ts.isJsxFragment(current)
      ) {
        return;
      }
      if (ts.isCallExpression(current) && this.refIntrinsicImport(current) !== null) {
        found = current;
        return;
      }
      ts.forEachChild(current, visit);
    };
    visit(node);
    return found;
  },

  /**
   * `16b-REF` — the first ref-handle name this expression reads, or `null`.
   *
   * Reads are matched by RESOLVED BINDING, not by spelling: a handle name is in
   * {@linkcode refHandleNames} only for this component, and a local shadow in a
   * nested scope resolves to a different binding. JSX subtrees are skipped for
   * the same reason as {@linkcode containsPropsChildrenRead}: they become
   * recipes, and their own attribute positions are classified separately.
   */
  refHandleReadIn(this: FunctionFrontendBuilder, node: ts.Node): string | null {
    if (this.refHandleNames.size === 0) return null;
    let found: string | null = null;
    const visit = (current: ts.Node): void => {
      if (found !== null) return;
      if (
        ts.isJsxElement(current) ||
        ts.isJsxSelfClosingElement(current) ||
        ts.isJsxFragment(current)
      ) {
        return;
      }
      if (ts.isIdentifier(current) && this.refHandleNames.has(current.text)) {
        const binding = this.resolved.resolveIdentifier(current);
        if (binding !== undefined && binding.origin.form === 'local') {
          found = current.text;
          return;
        }
      }
      ts.forEachChild(current, visit);
    };
    visit(node);
    return found;
  },

  /**
   * Does this expression read `props.children` outside any replaced JSX subtree?
   * JSX nodes are skipped because the expression lowering replaces them with a
   * recipe reference; their child slots belong to the later node walk.
   */
  containsPropsChildrenRead(this: FunctionFrontendBuilder, node: ts.Node): boolean {
    const propsParam = this.currentPropsParam;
    if (propsParam === null) return false;
    let found = false;
    const visit = (current: ts.Node): void => {
      if (found) return;
      if (
        ts.isJsxElement(current) ||
        ts.isJsxSelfClosingElement(current) ||
        ts.isJsxFragment(current)
      ) {
        return;
      }
      if (
        ts.isPropertyAccessExpression(current) &&
        ts.isIdentifier(current.expression) &&
        current.expression.text === propsParam &&
        current.name.text === 'children'
      ) {
        found = true;
        return;
      }
      ts.forEachChild(current, visit);
    };
    visit(node);
    return found;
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
    const callee = unwrap(call.expression);
    if (!ts.isIdentifier(callee)) return null;
    const binding = this.resolved.resolveIdentifier(callee);
    if (binding === undefined || binding.origin.form !== 'import') return null;
    if (!isLifecycleIntrinsicSpecifier(binding.origin.specifier)) return null;
    return binding.origin.importedName === 'ref' ? 'ref' : null;
  },
};

export type ExpressionMethods = typeof expressionMethods;

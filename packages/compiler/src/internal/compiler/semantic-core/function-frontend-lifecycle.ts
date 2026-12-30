/**
 * The function frontend compiler-erased intrinsics: lifecycle hooks and context providers/consumers.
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
import { CODES, spanOf, unwrap } from './component-body-grammar.ts';
import { lifecycleIntrinsicImport } from './function-frontend-support.ts';
import type {
  FunctionModelContextProvider,
  FunctionModelLifecycleHook,
  FunctionModelResource,
} from './function-model.ts';
import type { FunctionFrontendBuilder } from './function-frontend-builder.ts';

/** The lifecycle-hook intrinsic names this frontend admits. */
const LIFECYCLE_HOOK_INTRINSICS: ReadonlySet<string> = new Set([
  'onConnect',
  'onDispose',
  'onPropertyChange',
  'onError',
]);

/**
 * Whether one authored lifecycle callback reads the env/event `states`
 * property. The detection is syntactic and conservative:
 * - a destructured `states` property or a rest element counts;
 * - `env.states` / `env['states']` counts;
 * - using the `env` identifier anywhere except reading a different property
 *   (for example `env.host` or `env.signal`) counts, because passing the
 *   object onward may read states.
 */
function callbackUsesStates(
  callback: ts.ArrowFunction | ts.FunctionExpression,
  parameter: ts.ParameterDeclaration,
): boolean {
  if (ts.isObjectBindingPattern(parameter.name)) {
    for (const element of parameter.name.elements) {
      if (element.dotDotDotToken !== undefined) return true;
      if (!ts.isIdentifier(element.name)) return true;
      const propertyName =
        element.propertyName === undefined
          ? element.name.text
          : ts.isIdentifier(element.propertyName) || ts.isStringLiteral(element.propertyName)
            ? element.propertyName.text
            : element.name.text;
      if (propertyName === 'states') return true;
    }
    return false;
  }
  if (!ts.isIdentifier(parameter.name)) return false;
  const name = parameter.name.text;
  let uses = false;
  const visit = (node: ts.Node): void => {
    if (uses) return;
    if (ts.isPropertyAccessExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === name) {
        if (node.name.text === 'states') uses = true;
        return;
      }
    } else if (
      ts.isElementAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === name
    ) {
      uses = true;
      return;
    } else if (ts.isIdentifier(node) && node.text === name) {
      const parent = node.parent;
      if (
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node) ||
        ts.isParameter(parent)
      ) {
        return;
      }
      uses = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(callback.body);
  return uses;
}

export const lifecycleMethods = {
  /**
   * `16b-LC` option 1a — admit one direct top-level lifecycle intrinsic
   * statement of the generated element ROOT setup.
   *
   * Recognition is binding provenance, exactly like the `element`/`property`
   * decorator intrinsics: the callee must be a value-position identifier whose
   * resolved binding is a named import of '@openelement/element' (aliases
   * followed) whose imported name is `onConnect`/`onDispose`/`onPropertyChange`.
   * The root entry is the canonical intrinsic module. A local shadow, a
   * namespace member, a subpath or a foreign module's same-named function is
   * NOT an intrinsic and falls through to the pre-existing component-body
   * grammar (its `ExpressionStatement` refusal is the unchanged diagnostic).
   *
   * The callback is lowered as an ordinary authored expression in `handler`
   * mode (no tracked dependencies; type-erased). Its reads are classified by
   * the generator exactly like any other expression: setup locals become
   * closure captures, `props` is the live frozen props record, builtin globals
   * stay direct, and anything else keeps the leaf's existing fail-closed
   * binding gate. The generator emits the lowered text inside the
   * compiler-owned `__oe_rootInstance` factory; this call node itself never
   * reaches generated code.
   *
   * Slice boundary (no new diagnostic codes): placement/root/arity/shape
   * problems inside the admitted root use the existing function-frontend
   * `OEC9042` form code; a hook in any other component keeps the existing
   * `OEC9041` statement refusal because this method returns null there. The
   * callback admits exactly zero parameters (the pre-existing zero-argument
   * form) or ONE `env` parameter — an identifier or an object binding pattern,
   * no rest/optional/default form. The parameter is typed by the public
   * `onConnect`/`onDispose` signature and erased from the emitted module; the
   * generator passes the env argument only for the one-parameter form, so a
   * zero-argument callback keeps its exact bytes.
   */
  /**
   * The compiler-private admission check. Placement (root vs depth-1 retained
   * hostless child vs everywhere else) is NOT decided here: the generator owns
   * that verdict and fails closed with the authored span, because only the
   * emitted reference graph can tell whether a component is a retained body.
   */
  admitsLifecycle(this: FunctionFrontendBuilder, componentName: string): boolean {
    const admission = this.lifecycleAdmission;
    if (admission === undefined) return false;
    return admission.admission === 'module' || admission.root === componentName;
  },

  buildLifecycleHook(
    this: FunctionFrontendBuilder,
    statement: ts.ExpressionStatement,
    componentName: string,
  ): FunctionModelLifecycleHook | 'refused' | null {
    if (!this.admitsLifecycle(componentName)) return null;
    const expression = statement.expression;
    if (!ts.isCallExpression(expression)) return null;
    const importedName = lifecycleIntrinsicImport(this, expression);
    if (importedName === null || !LIFECYCLE_HOOK_INTRINSICS.has(importedName)) return null;
    const writtenName = importedName;
    if (expression.typeArguments !== undefined || expression.arguments.length !== 1) {
      this.fail(
        statement,
        CODES.form,
        `${writtenName}(...) takes exactly one inline function-expression callback`,
      );
      return 'refused';
    }
    const callback = unwrap(expression.arguments[0]!);
    if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) {
      this.fail(
        statement,
        CODES.form,
        `${writtenName}(...) needs an inline arrow/function-expression callback; an indirect ` +
          'function reference is outside the admitted lifecycle slice',
      );
      return 'refused';
    }
    if (callback.asteriskToken !== undefined) {
      this.fail(statement, CODES.form, `${writtenName}(...) cannot take a generator callback`);
      return 'refused';
    }
    const modifiers = ts.canHaveModifiers(callback) ? ts.getModifiers(callback) : undefined;
    if (modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) === true) {
      this.fail(
        statement,
        CODES.form,
        `the ${writtenName} callback must be synchronous; async callbacks (and async cleanups) ` +
          'are outside the lifecycle slice',
      );
      return 'refused';
    }
    if (callback.parameters.length > 1) {
      this.fail(
        statement,
        CODES.form,
        `the ${writtenName} callback takes at most one 'env' parameter (drop the extra one)`,
      );
      return 'refused';
    }
    const parameter = callback.parameters[0];
    if (parameter !== undefined) {
      if (
        parameter.dotDotDotToken !== undefined ||
        parameter.questionToken !== undefined ||
        parameter.initializer !== undefined
      ) {
        this.fail(
          statement,
          CODES.form,
          `the ${writtenName} 'env' parameter is a plain identifier or object binding pattern; ` +
            'rest, optional and default forms are outside the lifecycle slice',
        );
        return 'refused';
      }
      if (!ts.isIdentifier(parameter.name) && !ts.isObjectBindingPattern(parameter.name)) {
        this.fail(
          statement,
          CODES.form,
          `the ${writtenName} 'env' parameter must be an identifier or an object binding pattern`,
        );
        return 'refused';
      }
    }
    const lowered = this.expression(callback, 'handler');
    if (lowered === null) return 'refused';
    return {
      kind:
        importedName === 'onConnect'
          ? 'connect'
          : importedName === 'onDispose'
            ? 'dispose'
            : importedName === 'onError'
              ? 'error'
              : 'property-change',
      callback: lowered,
      receivesEnv: parameter !== undefined,
      usesStates: parameter !== undefined && callbackUsesStates(callback, parameter),
      span: spanOf(this.sourceFile, statement),
    };
  },

  /**
   * Auto-scope a direct top-level `effect(fn)` statement in a compiled
   * component. The call is lowered verbatim in `handler` mode and emitted as a
   * connection-scoped connect registration, equivalent to
   * `onConnect(() => effect(fn))`: the runtime effect's returned unsubscribe
   * becomes the connection cleanup, it never runs in the SSR producer, and a
   * disconnect/reconnect unsubscribes and restarts it. Nested `effect(...)`
   * inside `onConnect`/callbacks and plain non-component modules are untouched.
   */
  buildEffectHook(
    this: FunctionFrontendBuilder,
    statement: ts.ExpressionStatement,
    componentName: string,
  ): FunctionModelLifecycleHook | 'refused' | null {
    if (!this.admitsLifecycle(componentName)) return null;
    const expression = statement.expression;
    if (!ts.isCallExpression(expression)) return null;
    if (lifecycleIntrinsicImport(this, expression) !== 'effect') return null;
    if (expression.typeArguments !== undefined || expression.arguments.length !== 1) {
      this.fail(statement, CODES.form, 'effect(...) takes exactly one callback argument');
      return 'refused';
    }
    const lowered = this.expression(expression, 'handler');
    if (lowered === null) return 'refused';
    return {
      kind: 'connect',
      callback: lowered,
      receivesEnv: false,
      usesStates: false,
      wrapsEffect: true,
      span: spanOf(this.sourceFile, statement),
    };
  },

  /**
   * `16b-CTX` — the imported name when `call` invokes a canonical context
   * intrinsic (a named import of `@openelement/element`), or `null` for
   * anything else.
   *
   * Recognition is BINDING PROVENANCE only: a local shadow, a namespace member
   * and a foreign module's same-named function are NOT the intrinsic and keep
   * every pre-existing refusal.
   */
  contextIntrinsicImport(
    this: FunctionFrontendBuilder,
    call: ts.CallExpression,
  ): 'provideContext' | 'useContext' | null {
    const importedName = lifecycleIntrinsicImport(this, call);
    if (importedName === 'provideContext') return 'provideContext';
    if (importedName === 'useContext') return 'useContext';
    return null;
  },

  /**
   * `16b-CTX` — admit one direct top-level `provideContext(token, () => value)`
   * statement of a generated component setup.
   *
   * The call shape is deliberately as narrow as the other intrinsics: exactly two
   * arguments, no type arguments, the token lowered in `setup` mode (it is read
   * once, and in practice is a static module import), and the value as an INLINE
   * synchronous arrow/function expression taking no parameters — the THUNK whose
   * re-read is the lane's provider-change event. Refusals use the existing
   * `OEC9042` form code; no new diagnostic identity is introduced.
   *
   * Placement is the generator's verdict, like the lifecycle intrinsics: the
   * frontend admits module-wide and the emitter decides whether the component is
   * a retained setup body. Returns `null` when the statement is not this
   * intrinsic at all, so the pre-existing component-body grammar keeps its
   * refusal for a non-intrinsic statement.
   */
  buildContextProvider(
    this: FunctionFrontendBuilder,
    statement: ts.ExpressionStatement,
    componentName: string,
  ): FunctionModelContextProvider | 'refused' | null {
    if (!this.admitsLifecycle(componentName)) return null;
    const expression = statement.expression;
    if (!ts.isCallExpression(expression)) return null;
    if (this.contextIntrinsicImport(expression) !== 'provideContext') return null;
    const writtenName = 'provideContext';
    if (expression.typeArguments !== undefined || expression.arguments.length !== 2) {
      this.fail(
        statement,
        CODES.form,
        `${writtenName}(token, () => value) takes exactly a context token and one inline value thunk`,
      );
      return 'refused';
    }
    const token = this.expression(unwrap(expression.arguments[0]!), 'setup');
    if (token === null) return 'refused';
    const thunk = unwrap(expression.arguments[1]!);
    if (!ts.isArrowFunction(thunk) && !ts.isFunctionExpression(thunk)) {
      this.fail(
        statement,
        CODES.form,
        `${writtenName}(...) needs an INLINE arrow/function-expression value thunk; a plain value or ` +
          'an indirect function reference is outside the admitted context slice',
      );
      return 'refused';
    }
    if (thunk.asteriskToken !== undefined) {
      this.fail(statement, CODES.form, `${writtenName}(...) cannot take a generator value thunk`);
      return 'refused';
    }
    const modifiers = ts.canHaveModifiers(thunk) ? ts.getModifiers(thunk) : undefined;
    if (modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) === true) {
      this.fail(
        statement,
        CODES.form,
        `the ${writtenName} value thunk must be synchronous; an async provider value is outside ` +
          'the context slice',
      );
      return 'refused';
    }
    if (thunk.parameters.length !== 0) {
      this.fail(
        statement,
        CODES.form,
        `the ${writtenName} value thunk takes no parameters (it is re-read, not called with a value)`,
      );
      return 'refused';
    }
    const value = this.expression(thunk, 'handler');
    if (value === null) return 'refused';
    return { token, value, span: spanOf(this.sourceFile, statement) };
  },

  /**
   * `16b-CTX` — the imported name when `call` invokes a canonical `useContext`
   * intrinsic, or `null`.
   */
  useContextIntrinsicImport(this: FunctionFrontendBuilder, call: ts.CallExpression): string | null {
    return this.contextIntrinsicImport(call) === 'useContext' ? 'useContext' : null;
  },

  /**
   * `16b-CTX` — admit one `const value = useContext(token)` declaration as a
   * component-scope CONSUMER.
   *
   * The call takes exactly one argument (the token, lowered in `setup` mode) and
   * no type arguments. The declared name is bound to the compiler-owned
   * consumer-local Signal, so — unlike a `ref` handle — reading `.value` in a
   * tracked slot is the SUPPORTED use and needs no read-position gate.
   *
   * The declaration must be `const`: the retained setup record aliases it and
   * the signal identity is the contract (a reconnect writes into the SAME
   * object), so a reassignable binding would imply something the emitted code
   * cannot honour. Refusals keep `OEC9042`.
   */
  buildContextConsumer(
    this: FunctionFrontendBuilder,
    declaration: ts.VariableDeclaration,
    name: string,
    call: ts.CallExpression,
  ): FunctionModelResource | null {
    if (
      call.typeArguments !== undefined ||
      call.arguments.length !== 1 ||
      this.useContextIntrinsicImport(call) === null
    ) {
      this.fail(
        call,
        CODES.form,
        'useContext(token) takes exactly one context token and no type arguments',
      );
      return null;
    }
    const list = declaration.parent;
    if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.Const) === 0) {
      this.fail(
        call,
        CODES.form,
        'a useContext consumer must be declared with const: the consumer signal identity is the ' +
          'contract and the emitted alias is not reassignable',
      );
      return null;
    }
    const expression = this.expression(unwrap(call.arguments[0]!), 'setup');
    if (expression === null) return null;
    return {
      name,
      kind: 'context',
      expression,
      recipeId: null,
      span: spanOf(this.sourceFile, declaration),
    };
  },
};

export type LifecycleMethods = typeof lifecycleMethods;

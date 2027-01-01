/**
 * The function frontend component-scope declaration pass: setup locals, host access and ref handles.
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
import { REACTIVE_KINDS } from './scope-resolution-contract.ts';
import { localComponentChoice } from './component-choice.ts';
import { CODES, spanOf, unwrap } from './component-body-grammar.ts';
import { lifecycleIntrinsicImport } from './function-frontend-support.ts';
import type { FunctionModelBranchLocal, FunctionModelResource } from './function-model.ts';
import type { FunctionFrontendBuilder } from './function-frontend-builder.ts';

export const declarationMethods = {
  buildLocalHelper(
    this: FunctionFrontendBuilder,
    statement: ts.FunctionDeclaration,
  ): readonly FunctionModelBranchLocal[] {
    const binding = statement.name && this.resolved.resolveIdentifier(statement.name);
    if (
      !binding ||
      !statement.body ||
      statement.asteriskToken ||
      ts.getModifiers(statement)?.length
    ) {
      this.fail(statement, CODES.statement, 'expected a synchronous local function with a body');
      return [];
    }
    const initializer = this.expression(statement, 'setup');
    if (!initializer) return [];
    const captured = this.registry
      .get(initializer.id)!
      .reads.find((read) => REACTIVE_KINDS.has(read.value));
    if (captured) {
      this.fail(
        statement,
        CODES.statement,
        `pass the reactive value of '${captured.name}' as an argument so the call site tracks updates`,
      );
      return [];
    }
    return [{ binding: binding.id, initializer, span: spanOf(this.sourceFile, statement) }];
  },

  buildDeclaration(
    this: FunctionFrontendBuilder,
    declaration: ts.VariableDeclaration,
  ): FunctionModelResource | null {
    if (!ts.isIdentifier(declaration.name)) {
      this.fail(declaration, CODES.form, 'only plain identifier declarations are admitted');
      return null;
    }
    const start = declaration.name.getStart(this.sourceFile);
    if (this.registries.erasedDeclarations.has(start)) return null;
    const name = declaration.name.text;
    const registry = this.registries.choices.get(start);
    if (registry !== undefined) {
      return {
        name,
        kind: 'local',
        componentChoice: true,
        expression: this.expression(registry.key, 'setup', { componentRegistry: registry.entries }),
        recipeId: null,
        span: spanOf(this.sourceFile, declaration),
      };
    }
    const initializer = declaration.initializer;
    if (initializer === undefined) {
      this.fail(declaration, CODES.form, 'a declaration needs an initializer');
      return null;
    }
    const value = unwrap(initializer);
    const choice = localComponentChoice(this, declaration, value);
    if (choice !== null) {
      this.componentChoices.set(declaration.name.getStart(this.sourceFile), choice);
      return {
        name,
        kind: 'local',
        componentChoice: true,
        expression: this.expression(choice.condition, 'setup'),
        recipeId: null,
        span: spanOf(this.sourceFile, declaration),
      };
    }
    if (ts.isJsxElement(value) || ts.isJsxSelfClosingElement(value)) {
      // A direct JSX initializer is a reusable JSX value (M06b1a-2): one recipe
      // is created here and every `{name}` slot becomes its insertion site. The
      // recipe id is model metadata; the generator never re-derives the link.
      const recipeId = this.ensureRecipeId(value);
      if (recipeId === undefined) return null;
      this.localRecipeNames.set(name, recipeId);
      return {
        name,
        kind: 'local',
        expression: null,
        recipeId,
        span: spanOf(this.sourceFile, declaration),
      };
    }
    // `16b-CTX`: a `useContext(token)` declaration is a compiler-erased
    // CONSUMER, not a lowered snapshot. It is recognized BEFORE the generic
    // signal/computed branch on purpose: the host classifier reports
    // `useContext` as a factory whose result is a signal (so a tracked slot
    // reading `.value` is an ordinary reactive dependency), and this branch is
    // what turns that classification into the lane's own consumer RESOURCE —
    // one persistent consumer-local signal built by the retained setup factory,
    // so a reconnect writes into the SAME object.
    if (ts.isCallExpression(value) && this.useContextIntrinsicImport(value) !== null) {
      return this.buildContextConsumer(declaration, name, value);
    }
    const binding = this.resolved.resolveIdentifier(declaration.name);
    const kind = binding?.value;
    if (ts.isCallExpression(value) && (kind === 'signal' || kind === 'computed')) {
      const argument = value.arguments[0] ?? value;
      const expression = this.expression(argument, kind === 'computed' ? 'derived' : 'setup');
      return { name, kind, expression, recipeId: null, span: spanOf(this.sourceFile, declaration) };
    }
    // `16b-REF`: a `ref(...)` declaration is a compiler-erased NODE HANDLE, not
    // a lowered snapshot. Admission is binding provenance (a named import from
    // the canonical intrinsic specifiers, aliases followed) plus the call
    // shape; the handle's optional notification callback lowers in `handler`
    // mode, exactly like the plain `ref` attribute it is handed to, so its
    // reads are declared without becoming reactive dependencies.
    if (ts.isCallExpression(value) && this.refIntrinsicImport(value) !== null) {
      return this.buildRefHandle(declaration, name, value);
    }
    // `16b-REF` / `useHost`: a `useHost()` declaration is the OWNING ELEMENT as a
    // value. It needs no runtime channel and no lifetime of its own — the
    // retained setup factory already receives the element on its host record,
    // so the generator lowers this to one field read. Admission is binding
    // provenance (a named import from the canonical intrinsic specifiers) plus
    // the call shape; nothing is inferred from the spelling.
    if (ts.isCallExpression(value) && this.useHostIntrinsicImport(value) !== null) {
      return this.buildHostAccess(declaration, name, value);
    }
    if (ts.isCallExpression(value) && this.useFormInternalsIntrinsicImport(value) !== null) {
      return this.buildFormInternalsAccess(declaration, name, value);
    }
    const event = this.eventBindings.has(declaration.name.getStart(this.sourceFile));
    const expression = this.expression(value, 'setup', event ? { event: true } : undefined);
    return {
      name,
      kind: 'local',
      expression,
      recipeId: null,
      span: spanOf(this.sourceFile, declaration),
    };
  },

  /**
   * `16b-REF` — the imported name when `call` invokes a canonical `useHost`
   * intrinsic, or `null`.
   *
   * Same binding-provenance rule as `ref`: an identifier whose resolved binding
   * is a named import of one of {@linkcode LIFECYCLE_INTRINSIC_SPECIFIERS} with
   * the imported name `useHost`. A local shadow or a foreign same-named
   * function is not the intrinsic.
   */
  useHostIntrinsicImport(this: FunctionFrontendBuilder, call: ts.CallExpression): string | null {
    return lifecycleIntrinsicImport(this, call) === 'useHost' ? 'useHost' : null;
  },

  /** The imported name when `call` invokes the canonical `useFormInternals` intrinsic. */
  useFormInternalsIntrinsicImport(
    this: FunctionFrontendBuilder,
    call: ts.CallExpression,
  ): string | null {
    return lifecycleIntrinsicImport(this, call) === 'useFormInternals' ? 'useFormInternals' : null;
  },

  /**
   * ADR-0207 §3 — admit one `const internals = useFormInternals()` declaration
   * as this component's ElementInternals handle. The shell attaches the one
   * element-lifetime ElementInternals record; the compiler lowers the read to
   * one host-record field read, exactly like `useHost()`.
   */
  buildFormInternalsAccess(
    this: FunctionFrontendBuilder,
    declaration: ts.VariableDeclaration,
    name: string,
    call: ts.CallExpression,
  ): FunctionModelResource | null {
    if (call.typeArguments !== undefined || call.arguments.length !== 0) {
      this.fail(call, CODES.form, 'useFormInternals() takes no arguments and no type arguments');
      return null;
    }
    const list = declaration.parent;
    if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.Const) === 0) {
      this.fail(
        call,
        CODES.form,
        'a useFormInternals() accessor must be declared with const: the ElementInternals identity ' +
          'is the contract and the emitted alias is not reassignable',
      );
      return null;
    }
    return {
      name,
      kind: 'internals',
      expression: null,
      recipeId: null,
      span: spanOf(this.sourceFile, declaration),
    };
  },

  /**
   * `16b-REF` — admit one `const host = useHost()` declaration as this
   * component's OWNING ELEMENT.
   *
   * The call takes no arguments and no type arguments (the element type is not
   * author-chosen: a root's host is the generated element, a depth-1 retained
   * hostless child's is the nearest enclosing generated element). The
   * declaration must be `const` — the element identity never changes for an
   * instance, so a reassignable binding would imply something the lowered read
   * cannot honour.
   *
   * `expression` stays null: there is nothing to lower. The generator emits the
   * host-record field read, which is the same value the lifecycle/change/error
   * callbacks already receive as `env.host`.
   */
  buildHostAccess(
    this: FunctionFrontendBuilder,
    declaration: ts.VariableDeclaration,
    name: string,
    call: ts.CallExpression,
  ): FunctionModelResource | null {
    if (call.typeArguments !== undefined || call.arguments.length !== 0) {
      this.fail(call, CODES.form, 'useHost() takes no arguments and no type arguments');
      return null;
    }
    const list = declaration.parent;
    if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.Const) === 0) {
      this.fail(
        call,
        CODES.form,
        'a useHost() accessor must be declared with const: the element identity is the contract ' +
          'and the emitted alias is not reassignable',
      );
      return null;
    }
    return {
      name,
      kind: 'host',
      expression: null,
      recipeId: null,
      span: spanOf(this.sourceFile, declaration),
    };
  },

  /**
   * `16b-REF` — admit one `const handle = ref<T>(callback?)` declaration as a
   * component-scope NODE HANDLE.
   *
   * The call shape is deliberately as narrow as the other intrinsics: no type
   * arguments beyond the erased handle element type, at most one argument, and
   * that argument (when present) is an INLINE synchronous arrow or function
   * expression — the same attach/detach notification the plain `ref` channel
   * admits, so the compiler has exactly one ref contract. A non-inline
   * callback, a second argument, a generator, an `async` form or a rest/
   * optional/default parameter fails closed with the existing `OEC9042` form
   * code; no new diagnostic identity is introduced.
   */
  buildRefHandle(
    this: FunctionFrontendBuilder,
    declaration: ts.VariableDeclaration,
    name: string,
    call: ts.CallExpression,
  ): FunctionModelResource | null {
    // The emitted alias is a `const` (the handle identity IS the contract: it
    // survives mount/claim and a reconnect must observe the same object). An
    // authored `let` would imply reassignment the emitted code cannot honor, so
    // it fails closed here instead of diverging silently.
    const list = declaration.parent;
    if (!ts.isVariableDeclarationList(list) || (list.flags & ts.NodeFlags.Const) === 0) {
      this.fail(
        call,
        CODES.form,
        'a ref handle must be declared with const: the handle identity is the contract and the ' +
          'emitted alias is not reassignable',
      );
      return null;
    }
    if (call.arguments.length > 1) {
      this.fail(
        call,
        CODES.form,
        'ref(...) takes at most one inline callback (the attach/detach notification)',
      );
      return null;
    }
    const span = spanOf(this.sourceFile, declaration);
    const argument = call.arguments[0];
    if (argument === undefined) {
      this.refHandleNames.add(name);
      return { name, kind: 'ref', expression: null, recipeId: null, span };
    }
    const callback = unwrap(argument);
    if (!ts.isArrowFunction(callback) && !ts.isFunctionExpression(callback)) {
      this.fail(
        call,
        CODES.form,
        'ref(...) needs an INLINE arrow/function-expression callback; an indirect function ' +
          'reference is outside the admitted ref slice',
      );
      return null;
    }
    if (callback.asteriskToken !== undefined) {
      this.fail(call, CODES.form, 'a ref callback cannot be a generator');
      return null;
    }
    const modifiers = ts.canHaveModifiers(callback) ? ts.getModifiers(callback) : undefined;
    if (modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) === true) {
      this.fail(
        call,
        CODES.form,
        'the ref callback must be synchronous; an async callback (and an async cleanup) is ' +
          'outside the ref slice',
      );
      return null;
    }
    if (callback.parameters.length > 1) {
      this.fail(call, CODES.form, "a ref callback takes at most one 'element' parameter");
      return null;
    }
    const parameter = callback.parameters[0];
    if (
      parameter !== undefined &&
      (parameter.dotDotDotToken !== undefined ||
        parameter.questionToken !== undefined ||
        parameter.initializer !== undefined ||
        !ts.isIdentifier(parameter.name))
    ) {
      this.fail(
        call,
        CODES.form,
        'a ref callback parameter is a plain identifier; rest, optional, default and ' +
          'destructuring forms are outside the ref slice',
      );
      return null;
    }
    const lowered = this.expression(callback, 'handler');
    if (lowered === null) return null;
    this.refHandleNames.add(name);
    return { name, kind: 'ref', expression: lowered, recipeId: null, span };
  },
};

export type DeclarationMethods = typeof declarationMethods;

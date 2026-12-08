/**
 * The function-component frontend builder: ONE private state machine whose
 * passes are the method tables in the sibling `function-frontend-*` modules.
 *
 * Split out of `function-frontend.ts` (Alpha18 bigpass-l2); every body below is
 * the original file's text moved verbatim. This module owns the shared state —
 * source file, resolved module, expression registry, diagnostics, recipe
 * bookkeeping and the per-component cursors — and the passes that drive the
 * whole tree (component assembly, setup-statement dispatch, module assembly).
 * The sibling tables are installed on this class's prototype after the class
 * declaration: the frontend's passes recurse into each other across module
 * boundaries, so a receiver-typed table is what keeps every method body
 * byte-identical and the import graph a DAG. The installation fails loudly on
 * a duplicate method name so a future edit cannot silently shadow one pass with
 * another.
 */
import ts from 'typescript';
import {
  buildComponentBody,
  buildComponentReturn,
  CODES,
  spanOf,
} from './component-body-grammar.ts';
import type { ComponentBodyHost } from './component-body-grammar.ts';
import type { PropsTypeModuleResolver } from './props-type.ts';
import { classifyPropsParameter, staticDefaultLiteral } from './props-parameter.ts';
import type { PropsMemberDefault, PropsParameterBinding } from './props-parameter.ts';
import { buildMutableGuardLocal } from './mutable-guard-local.ts';
import { checkComponentChoiceUses, type ComponentChoice } from './component-choice.ts';
import { componentRegistries, type ComponentRegistries } from './component-registry.ts';
import {
  localAsyncEventBindings,
  moduleAsyncEvents,
  type ModuleAsyncEvent,
} from './async-event-handlers.ts';
import { SetupConditionBindings } from './setup-condition-bindings.ts';
import { diagnosticAt } from './diagnostics/index.ts';
import { createExpressionRegistry } from './expression-registry.ts';
import type { ExpressionRegistry } from './expression-registry.ts';
import { expressionMethods } from './function-frontend-expressions.ts';
import type { ExpressionMethods } from './function-frontend-expressions.ts';
import { lifecycleMethods } from './function-frontend-lifecycle.ts';
import type { LifecycleMethods } from './function-frontend-lifecycle.ts';
import { declarationMethods } from './function-frontend-declarations.ts';
import type { DeclarationMethods } from './function-frontend-declarations.ts';
import { nodeMethods } from './function-frontend-nodes.ts';
import type { NodeMethods } from './function-frontend-nodes.ts';
import { installMethods } from './method-tables.ts';
import {
  GUARDED_LOCAL_NOT_PLAIN_REFUSAL,
  isPlainGuardedLocal,
  type ComponentCandidate,
} from './function-frontend-support.ts';
import type {
  FunctionExpressionRef,
  FunctionLifecycleAdmission,
  FunctionModelBranchLocal,
  FunctionModelComponent,
  FunctionModelContextProvider,
  FunctionModelFragment,
  FunctionModelImport,
  FunctionModelLifecycleHook,
  FunctionModelModule,
  FunctionModelElement,
  FunctionModelComponentRef,
  FunctionModelRecipe,
  FunctionModelResource,
} from './function-model.ts';
import type { CompilerDiagnostic } from './diagnostics/index.ts';
import { bindingKey, type EvaluationMode, type ResolvedModule } from './scope-resolution.ts';

export class FunctionFrontendBuilder {
  // ── pass method tables (implementations installed on the prototype below) ──
  //
  // Each pass module owns its methods as a receiver-typed table; these
  // declarations give the class the merged method vocabulary WITHOUT a second
  // hand-written signature: every entry is the owning table's own type. A
  // method that appears here but is missing from its table fails to typecheck
  // at the call site, and a table method that no pass needs is caught by lint.
  declare recipeReference: ExpressionMethods['recipeReference'];
  declare ensureRecipeId: ExpressionMethods['ensureRecipeId'];
  declare registerChildrenRecipe: ExpressionMethods['registerChildrenRecipe'];
  declare expression: ExpressionMethods['expression'];
  declare misplacedRefCall: ExpressionMethods['misplacedRefCall'];
  declare refHandleReadIn: ExpressionMethods['refHandleReadIn'];
  declare containsPropsChildrenRead: ExpressionMethods['containsPropsChildrenRead'];
  declare refIntrinsicImport: ExpressionMethods['refIntrinsicImport'];
  declare admitsLifecycle: LifecycleMethods['admitsLifecycle'];
  declare buildLifecycleHook: LifecycleMethods['buildLifecycleHook'];
  declare contextIntrinsicImport: LifecycleMethods['contextIntrinsicImport'];
  declare buildContextProvider: LifecycleMethods['buildContextProvider'];
  declare useContextIntrinsicImport: LifecycleMethods['useContextIntrinsicImport'];
  declare buildContextConsumer: LifecycleMethods['buildContextConsumer'];
  declare buildDeclaration: DeclarationMethods['buildDeclaration'];
  declare useHostIntrinsicImport: DeclarationMethods['useHostIntrinsicImport'];
  declare buildHostAccess: DeclarationMethods['buildHostAccess'];
  declare buildRefHandle: DeclarationMethods['buildRefHandle'];
  declare buildBranch: NodeMethods['buildBranch'];
  declare buildNode: NodeMethods['buildNode'];
  declare buildChildren: NodeMethods['buildChildren'];
  declare buildSlot: NodeMethods['buildSlot'];
  declare tryBuildList: NodeMethods['tryBuildList'];
  declare buildEntryTemplate: NodeMethods['buildEntryTemplate'];
  declare buildElement: NodeMethods['buildElement'];
  declare buildComponentRef: NodeMethods['buildComponentRef'];
  declare buildAttributes: NodeMethods['buildAttributes'];

  readonly sourceFile: ts.SourceFile;
  readonly resolved: ResolvedModule;
  readonly registry: ExpressionRegistry;
  readonly resolveTypeModule: PropsTypeModuleResolver | undefined;
  readonly moduleAsyncEvents: readonly ModuleAsyncEvent[];
  readonly erasedRegistryDeclarations: Set<number> = new Set<number>();
  /** `16b-LC`: the compiler-private lifecycle admission mode for this module. */
  readonly lifecycleAdmission: FunctionLifecycleAdmission | undefined;
  readonly diagnostics: CompilerDiagnostic[] = [];
  readonly recipeIds: Map<ts.Node, string> = new Map<ts.Node, string>();
  readonly componentBindings: Map<string, ts.Identifier> = new Map<string, ts.Identifier>();
  readonly componentChoices: Map<number, ComponentChoice> = new Map<number, ComponentChoice>();
  registries: ComponentRegistries = {
    choices: new Map(),
    trackedChoices: new Map(),
    erasedDeclarations: new Set(),
  };
  /**
   * Component-scope identifier → recipe id for a direct JSX initializer
   * (M06b1a-2): the one place a `{name}` slot is known to be an insertion site
   * rather than a dynamic text read. Reset per component so a name can never
   * leak a recipe across components.
   */
  localRecipeNames: Map<string, string> = new Map<string, string>();
  /** List-mapper parameters enclosing the slot being built (shadowing guard). */
  readonly entryParameters: string[] = [];
  recipeCounter = 0;
  childrenRecipeCounter = 0;

  constructor(
    sourceFile: ts.SourceFile,
    resolved: ResolvedModule,
    lifecycleAdmission: FunctionLifecycleAdmission | undefined,
    resolveTypeModule?: PropsTypeModuleResolver,
  ) {
    // Deferred seam install: the prototype tables are installed once, before
    // the first pass can run (see ensureMethodTablesInstalled).
    ensureMethodTablesInstalled();
    this.sourceFile = sourceFile;
    this.resolved = resolved;
    this.lifecycleAdmission = lifecycleAdmission;
    this.resolveTypeModule = resolveTypeModule;
    this.moduleAsyncEvents = moduleAsyncEvents(resolved);
    this.registry = createExpressionRegistry({
      module: resolved,
      recipeReference: (jsx) => this.recipeReference(jsx),
    });
  }

  /** Recipes created while lowering expressions; drained by the component walk. */
  readonly pendingRecipes: Array<
    | { readonly id: string; readonly jsx: ts.JsxElement | ts.JsxSelfClosingElement }
    | { readonly id: string; readonly fragment: FunctionModelFragment }
  > = [];

  /**
   * `16b-REF` — the current component's declared ref-handle names.
   *
   * A handle's `current` field is written on attach and cleared on detach; it
   * notifies nothing. A TRACKED slot reading it would therefore be a one-shot
   * snapshot (the exact "silently SSR-only surface" defect the generated lane
   * exists to remove), so a handle may only be READ from a `handler`-mode
   * expression — a `ref` attribute or an authored callback body. This set is
   * the source of that refusal; it is rebuilt per component, like
   * `localRecipeNames`.
   */
  refHandleNames: Set<string> = new Set<string>();

  // ── diagnostics ────────────────────────────────────────────────────────

  fail(node: ts.Node, code: string, message: string): void {
    this.diagnostics.push(
      diagnosticAt(node.getSourceFile() ?? this.sourceFile, node, code, message),
    );
  }

  hasErrors(): boolean {
    return this.diagnostics.length > 0;
  }

  entryMode: EvaluationMode = 'inline';
  currentEntryMode(): EvaluationMode {
    return this.entryMode;
  }
  currentPropsParam: string | null = null;
  /** Named props record of the CURRENT component, set only for a destructured parameter. */
  currentPropsRecord: string | null = null;
  /**
   * A19-01: the props-record access path each destructured binding lowers to,
   * keyed by `bindingKey`. Only a NESTED pattern element needs an entry; a
   * one-level member's path IS the resolver's `propName`.
   */
  currentPropsMemberPaths: ReadonlyMap<string, readonly string[]> | null = null;
  /**
   * A19-01: the authored STATIC default each DEFAULTED destructured binding
   * carries, keyed by `bindingKey`. Unlike `currentPropsMemberPaths` this map
   * carries EVERY defaulted binding (a one-level renamed member included), so
   * the read site can emit the `=== undefined` fallback without a resolver.
   */
  currentPropsMemberDefaults: ReadonlyMap<string, PropsMemberDefault> | null = null;
  /** The component whose subtree is being built (spread key facts come from it). */
  currentComponentNode: ts.FunctionLikeDeclaration | null = null;
  asyncEventBindings: ReadonlySet<number> = new Set();

  diagnosticsView(): readonly CompilerDiagnostic[] {
    return this.diagnostics;
  }

  // ── component / body ───────────────────────────────────────────────────

  buildComponent(candidate: ComponentCandidate): FunctionModelComponent | null {
    this.componentChoices.clear();
    this.localRecipeNames = new Map();
    this.refHandleNames = new Set();
    const node = candidate.node;
    this.registries = componentRegistries(this, node.body);
    for (const start of this.registries.erasedDeclarations)
      this.erasedRegistryDeclarations.add(start);
    this.currentComponentNode = node;
    const localEvents = localAsyncEventBindings(node.body, this.resolved);
    this.asyncEventBindings =
      this.moduleAsyncEvents.length === 0
        ? localEvents
        : new Set([
            ...localEvents,
            ...this.moduleAsyncEvents
              .filter(({ eventOwned }) => eventOwned)
              .map(({ start }) => start),
          ]);
    const parameters = node.parameters;
    if (parameters.length > 1) {
      this.fail(node, CODES.shape, 'a function component takes at most one props parameter');
      return null;
    }
    let propsParam: string | null = null;
    const parameter = parameters[0];
    // A18-06 / #1820: a DESTRUCTURED parameter lowers onto the named props
    // record (`function C({a, b}: T)` reads the same live `props.a` getters the
    // named spelling does). Unsupported pattern variants are refused here with
    // their authored span; the model's props name becomes the compiler-owned
    // record alias, and the expression lowering rewrites each member read.
    this.currentPropsRecord = null;
    this.currentPropsMemberPaths = null;
    this.currentPropsMemberDefaults = null;
    const propsParameter = classifyPropsParameter(parameter);
    if (propsParameter.kind === 'refused') {
      this.fail(
        propsParameter.node,
        propsParameter.refusal === 'parameter' ? CODES.shape : CODES.form,
        propsParameter.message,
      );
      return null;
    }
    if (propsParameter.kind === 'named') propsParam = propsParameter.name;
    else if (propsParameter.kind === 'destructured') {
      propsParam = propsParameter.record;
      this.currentPropsRecord = propsParameter.record;
      this.currentPropsMemberPaths = this.resolvePropsMemberPaths(propsParameter.bindings);
      this.currentPropsMemberDefaults = this.resolvePropsMemberDefaults(propsParameter.bindings);
    }

    const resources: FunctionModelResource[] = [];
    const conditions: FunctionExpressionRef[] = [];
    let conditionBindings: SetupConditionBindings | undefined;
    const lifecycle: FunctionModelLifecycleHook[] = [];
    const contextProviders: FunctionModelContextProvider[] = [];
    const body = node.body;
    if (body === undefined) {
      this.fail(node, CODES.shape, 'a function component must have a body');
      return null;
    }
    // The body grammar handles statement guards and the mixed JSX/text output
    // shape shared by block and expression bodies.
    const host: ComponentBodyHost = {
      sourceFile: this.sourceFile,
      componentNode: node,
      setupStatement: (statement) =>
        this.buildSetupStatement(statement, candidate, resources, lifecycle, contextProviders),
      setupCondition: (statement) => {
        conditionBindings ??= new SetupConditionBindings(this);
        if (!conditionBindings.admit(statement, resources)) return;
        const lowered = this.expression(statement, 'setup', { setupCondition: true });
        if (lowered !== null) conditions.push(lowered);
      },
      branchLocals: (statement) => this.buildBranchLocals(statement),
      mutableBranchLocal: (statement, assignments, block) =>
        buildMutableGuardLocal(this, statement, assignments, block),
      fail: (failing, code, message) => this.fail(failing, code, message),
      expression: (expression, mode) => this.expression(expression, mode),
      branch: (branch) => this.buildBranch(branch),
    };
    const roots = ts.isBlock(body)
      ? buildComponentBody(host, body)
      : buildComponentReturn(host, body);
    if (roots === null) return null;
    conditionBindings?.checkEscapingWrites(body);
    checkComponentChoiceUses(this, body);

    const recipes: FunctionModelRecipe[] = [];
    while (this.pendingRecipes.length > 0) {
      const entry = this.pendingRecipes.shift()!;
      if ('fragment' in entry) {
        recipes.push({ id: entry.id, target: entry.fragment, span: entry.fragment.span });
        continue;
      }
      const target = this.buildNode(entry.jsx) as
        | FunctionModelElement
        | FunctionModelComponentRef
        | null;
      if (target === null || (target.kind !== 'element' && target.kind !== 'component-ref')) {
        this.fail(
          entry.jsx,
          CODES.form,
          'a recipe target must be an element or a component reference',
        );
        continue;
      }
      recipes.push({ id: entry.id, target, span: spanOf(this.sourceFile, entry.jsx) });
    }
    if (this.hasErrors()) return null;
    return {
      name: candidate.name,
      propsParam,
      ...(propsParameter.kind === 'snapshot' && {
        propsPattern: {
          source: propsParameter.pattern.getText(this.sourceFile),
          // EVERY leaf the admitted pattern binds, in written order, each with
          // its OWN identifier span — the classifier's walk already recorded the
          // nested leaves and rest names, so the model never re-derives the
          // pattern shape from the top-level element names alone.
          bindings: propsParameter.bindings.map(({ name, node }) => ({
            name,
            span: spanOf(this.sourceFile, node),
          })),
          span: spanOf(this.sourceFile, propsParameter.pattern),
        },
      }),
      resources:
        conditionBindings === undefined
          ? resources
          : resources.map((resource) =>
              conditionBindings?.isMutable(resource) === true
                ? { ...resource, mutable: true }
                : resource,
            ),
      ...(conditions.length === 0 ? {} : { setupConditions: conditions }),
      recipes,
      roots,
      lifecycle,
      contextProviders,
      span: spanOf(this.sourceFile, node),
    };
  }

  /**
   * `16b-ER` — lower one component-body SETUP statement.
   *
   * A setup statement is a variable declaration (the `signal`/`computed`/
   * `local`/`ref`/`host`/`context` resource forms and the reusable-JSX forms
   * `buildDeclaration` owns) or a compiler-erased lifecycle/context intrinsic.
   * Returns `false` when the statement is not a setup statement, which is the
   * only case the body grammars treat positionally (a return or a guard).
   */
  buildSetupStatement(
    statement: ts.Statement,
    candidate: ComponentCandidate,
    resources: FunctionModelResource[],
    lifecycle: FunctionModelLifecycleHook[],
    contextProviders: FunctionModelContextProvider[],
  ): boolean {
    if (ts.isExpressionStatement(statement)) {
      // `16b-LC` option 1a: a direct top-level lifecycle intrinsic in the
      // admitted generated-element ROOT setup. Not a model node and not a
      // resource: it is erased into the compiler-owned instance factory.
      const lifecycleHook = this.buildLifecycleHook(statement, candidate.name);
      if (lifecycleHook === 'refused') return true;
      if (lifecycleHook !== null) {
        lifecycle.push(lifecycleHook);
        return true;
      }
      // `16b-CTX`: a direct top-level `provideContext(token, () => value)`.
      // Also a compiler-erased intrinsic with no model node of its own: the
      // generator emits the registration inside the retained setup factory.
      const contextProvider = this.buildContextProvider(statement, candidate.name);
      if (contextProvider === 'refused') return true;
      if (contextProvider !== null) {
        contextProviders.push(contextProvider);
        return true;
      }
      return false;
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const resource = this.buildDeclaration(declaration);
        if (resource !== null) resources.push(resource);
      }
      return true;
    }
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name !== undefined &&
      statement.body !== undefined &&
      statement.asteriskToken === undefined
    ) {
      const async = ts
        .getModifiers(statement)
        ?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword);
      if (async && !this.asyncEventBindings.has(statement.name.getStart(this.sourceFile)))
        return false;
      const expression = this.expression(statement, 'setup', async ? { asyncEvent: true } : {});
      resources.push({
        name: statement.name.text,
        kind: 'local',
        expression,
        recipeId: null,
        span: spanOf(this.sourceFile, statement),
      });
      return true;
    }
    return false;
  }

  /**
   * A19-01 — the props-record access path of every NESTED destructured props
   * binding, keyed by binding identity. A one-level member needs no entry: its
   * path IS the resolver's `propName`.
   */
  resolvePropsMemberPaths(
    bindings: readonly PropsParameterBinding[],
  ): ReadonlyMap<string, readonly string[]> | null {
    const paths = new Map<string, readonly string[]>();
    for (const binding of bindings) {
      if (binding.path.length <= 1) continue;
      const resolved = this.resolved.resolveIdentifier(binding.node);
      if (resolved === undefined) continue;
      paths.set(bindingKey(resolved.id), binding.path);
    }
    return paths.size === 0 ? null : paths;
  }

  /**
   * A19-01 — the authored STATIC default of every DEFAULTED destructured props
   * binding, keyed by binding identity.
   *
   * Deliberately NOT filtered by `path.length <= 1`: a path that keeps
   * caller-resolved props applies the authored default nowhere else, so the
   * read site is the only place the `=== undefined` fallback can live, and a
   * renamed one-level member (`{ label: alias = "ready" }`) needs it exactly as
   * much as a nested one.
   */
  resolvePropsMemberDefaults(
    bindings: readonly PropsParameterBinding[],
  ): ReadonlyMap<string, PropsMemberDefault> | null {
    const defaults = new Map<string, PropsMemberDefault>();
    for (const binding of bindings) {
      if (binding.defaultLiteral === undefined) continue;
      const literal = staticDefaultLiteral(binding.defaultLiteral);
      if (literal === null) continue;
      const resolved = this.resolved.resolveIdentifier(binding.node);
      if (resolved === undefined) continue;
      defaults.set(bindingKey(resolved.id), { ...literal, path: binding.path });
    }
    return defaults.size === 0 ? null : defaults;
  }

  buildBranchLocals(statement: ts.VariableStatement): readonly FunctionModelBranchLocal[] {
    const locals: FunctionModelBranchLocal[] = [];
    if (!(statement.declarationList.flags & ts.NodeFlags.Const)) {
      this.fail(statement, CODES.statement, 'a guarded local must be a const declaration');
      return locals;
    }
    for (const declaration of statement.declarationList.declarations) {
      const resource = this.buildDeclaration(declaration);
      if (resource === null) continue;
      if (!isPlainGuardedLocal(resource)) {
        this.fail(declaration, CODES.statement, GUARDED_LOCAL_NOT_PLAIN_REFUSAL);
        continue;
      }
      if (!ts.isIdentifier(declaration.name) || resource.expression === null) continue;
      const binding = this.resolved.resolveIdentifier(declaration.name);
      if (binding !== undefined) {
        locals.push({ binding: binding.id, initializer: resource.expression, span: resource.span });
      }
    }
    return locals;
  }

  build(candidates: readonly ComponentCandidate[]): FunctionModelModule | null {
    const components: FunctionModelComponent[] = [];
    for (const candidate of candidates) {
      if (candidate.bindingName !== undefined) {
        this.componentBindings.set(candidate.name, candidate.bindingName);
      }
    }
    for (const candidate of candidates) {
      this.currentPropsParam =
        candidate.node.parameters[0] !== undefined &&
        ts.isIdentifier(candidate.node.parameters[0].name)
          ? candidate.node.parameters[0].name.text
          : null;
      const component = this.buildComponent(candidate);
      if (component !== null) components.push(component);
    }
    if (this.hasErrors()) return null;
    return {
      file: this.sourceFile.fileName,
      components,
      expressions: this.registry,
      imports: this.collectModuleImports(),
      ...(this.erasedRegistryDeclarations.size === 0
        ? {}
        : { erasedRegistryDeclarations: this.erasedRegistryDeclarations }),
      ...(this.moduleAsyncEvents.length === 0 ? {} : { moduleAsyncEvents: this.moduleAsyncEvents }),
    };
  }

  /**
   * The module's static import table. Type-only and side-effect imports carry
   * no readable binding, so they are not part of it; a named alias keeps the
   * authored `imported as local` spelling.
   */
  collectModuleImports(): FunctionModelImport[] {
    const imports: FunctionModelImport[] = [];
    for (const statement of this.sourceFile.statements) {
      if (!ts.isImportDeclaration(statement)) continue;
      if (!ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const clause = statement.importClause;
      if (clause === undefined || clause.isTypeOnly) continue;
      const specifier = statement.moduleSpecifier.text;
      if (clause.name !== undefined) {
        imports.push({ specifier, imported: 'default', local: clause.name.text, form: 'default' });
      }
      const bindings = clause.namedBindings;
      if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        imports.push({
          specifier,
          imported: '*',
          local: bindings.name.text,
          form: 'namespace',
        });
      } else if (bindings !== undefined) {
        for (const element of bindings.elements) {
          if (element.isTypeOnly) continue;
          imports.push({
            specifier,
            imported: (element.propertyName ?? element.name).text,
            local: element.name.text,
            form: 'named',
          });
        }
      }
    }
    return imports;
  }
}

const INSTALL_LABEL = 'function-frontend: duplicate builder method';

/**
 * One-time, DEFERRED installation of the pass method tables on the prototype.
 *
 * Module-scope installation is a side effect the package's side-effect-free
 * module contract lets a bundler tree-shake away (the pack-surface gate rejects
 * it); the first builder construction installs the tables instead, so the loud
 * duplicate-method check still runs on every entry before any pass executes.
 */
let methodTablesInstalled = false;
export function ensureMethodTablesInstalled(): void {
  if (methodTablesInstalled) return;
  methodTablesInstalled = true;
  installMethods(FunctionFrontendBuilder.prototype, expressionMethods, INSTALL_LABEL);
  installMethods(FunctionFrontendBuilder.prototype, lifecycleMethods, INSTALL_LABEL);
  installMethods(FunctionFrontendBuilder.prototype, declarationMethods, INSTALL_LABEL);
  installMethods(FunctionFrontendBuilder.prototype, nodeMethods, INSTALL_LABEL);
}

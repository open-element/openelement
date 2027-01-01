/**
 * The dynamic server HTML producer: `<Name>__ssr(props, host)`.
 *
 * Split from `server-emission.ts` (Alpha18 L1). This module owns the producer
 * body — the request-time setup bindings (context providers, per-render
 * `signal`/`computed` creation, the pruned local set) — plus the reusable-JSX
 * render helpers and the server-reachability walk that decides which locals the
 * producer actually evaluates.
 *
 * This module is also the SSR walk's composition root. The walk and the element
 * emitter are recursive, so the recursion is dependency-injected rather than
 * imported (see `server-walk-contract.ts`): the producer assembles the
 * `SsrNodeHandlers` table and binds the one `ssrWalk`, `server-walk.ts`
 * receives the table as a parameter, and `server-element.ts` receives the bound
 * walk as a parameter. The import graph stays one-way (entry -> walk/element ->
 * contract/shared primitives only).
 */

import type { EmissionHelpers } from './runtime-imports.ts';
import {
  type FunctionModelNode,
  type FunctionModelComponent,
  type FunctionModelAttribute,
  type FunctionExpressionRef,
  type FunctionModelRecipe,
} from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  type SlotAnchors,
  normalizeTextRuns,
  textSlotOrdinals,
  referencedRecipeIds,
} from './structure-emission-view.ts';
import { assertTextBoundaryContext } from './structure-text.ts';
import { treeHasComposition } from './structure-claimability.ts';
import { CLIENT_ONLY_ATTRIBUTE_CHANNELS } from './attribute-channels.ts';
import { type EmitState } from './emission-state.ts';
import { type LeafEmissionContext } from './emission-context.ts';
import {
  MOUNT_HOST,
  SSR_CHILDREN_RENDER,
  INTERNAL_PREFIX,
  IDENTIFIER_PATTERN,
  SSR_HELPER_PREFIX,
  SSR_SUFFIX,
  MOUNT_PROPS,
} from './emission-names.ts';
import { emitHostBindings, recordFor, declareReads } from './emission-dependencies.ts';
import {
  pushParts,
  nextName,
  push,
  fragmentLineCount,
  shiftGeneratedLines,
} from './emission-text.ts';
import {
  emitPropsPattern,
  emitSetupBinding,
  emitSetupCondition,
  setupConditions,
  withSetupConditions,
} from './setup-emission.ts';
import { collectPropsPatternLocals } from './resource-locals.ts';
import {
  componentNeedsSsrContextScope,
  componentUsesContextIntrinsic,
  emitSsrContextScope,
  emitContextProviders,
} from './instance-context-emission.ts';
import { SSR_CONTEXT_PARAM } from './instance-records.ts';
import { createEmitState, failedSsr, type SsrEmission } from './component-state.ts';
import { emitDynamicSsrNodes } from './server-walk.ts';
import { emitDynamicSsrElement } from './server-element.ts';
import { type SsrNodeHandlers, type SsrNodeWalk } from './server-walk-contract.ts';

/**
 * The SSR walk's dispatched handlers, assembled from the element module. The
 * element entry injects the bound `ssrWalk` (its children are rendered by
 * calling the walk back).
 */
const ssrHandlers: SsrNodeHandlers = {
  element: (...args) => emitDynamicSsrElement(...args, ssrWalk),
};

/**
 * The ONE bound SSR walk: `server-walk.ts`'s `emitDynamicSsrNodes` with the
 * handler table above already supplied. Hoisted as a function declaration so
 * the table above may name it; it is only ever CALLED at emit time, after
 * module evaluation has initialised both bindings.
 */
function ssrWalk(...args: Parameters<SsrNodeWalk>): boolean {
  return emitDynamicSsrNodes(ssrHandlers, ...args);
}

/**
 * M08 composition SSR — one module-local render function per referenced
 * reusable-JSX/children recipe. All function names are published before any
 * body is emitted so a site inside another recipe body can reference any
 * recipe (the mount graph is acyclic, so this cannot recurse unboundedly).
 * Each helper is its own text/ordinal chunk, matching the mount recipe body and
 * the claim-time recipe chunk.
 */
function emitSsrRecipeHelpers(
  state: EmitState,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): boolean {
  const referenced = referencedRecipeIds(state.component);
  if (referenced.size === 0) return true;
  const plans: Array<{ readonly recipe: FunctionModelRecipe; readonly name: string }> = [];
  for (const recipe of state.component.recipes) {
    if (!referenced.has(recipe.id)) continue;
    const name = nextName(state, 'ssrRecipe');
    state.ssrRecipeVars.set(recipe.id, name);
    plans.push({ recipe, name });
  }
  for (const plan of plans) {
    const outerOrdinals = state.textOrdinals;
    const prepared = normalizeTextRuns([plan.recipe.target]);
    state.textOrdinals = textSlotOrdinals(prepared);
    if (!assertTextBoundaryContext(state, prepared)) {
      state.textOrdinals = outerOrdinals;
      return false;
    }
    push(state, `function ${plan.name}() {`, plan.recipe.span);
    state.indent += 1;
    const outVar = nextName(state, 'ssrOut');
    push(state, `const ${outVar} = [];`);
    const outerDepth = state.recipeDepth;
    state.recipeDepth = outerDepth + 1;
    const emitted = ssrWalk(
      state,
      prepared,
      outVar,
      !state.emission.inheritedNamespace.has(`r:${state.component.name}:${plan.recipe.id}`),
      records,
      null,
    );
    state.recipeDepth = outerDepth;
    state.textOrdinals = outerOrdinals;
    if (!emitted) return false;
    push(state, `return ${outVar}.join("");`);
    state.indent -= 1;
    push(state, '}');
  }
  return true;
}

/**
 * Which local setup resources the dynamic SSR producer actually evaluates.
 *
 * The producer used to declare/evaluate EVERY local setup resource, even one
 * referenced only from a client-only channel (an event handler or ref
 * callback). Those expressions can read imported callables, so an unused
 * declaration made `__ssr` request a callable it never used. This walk mirrors
 * the producer's traversal — server-rendered text, attribute/boolean values,
 * condition/list expressions, component-reference prop records and every
 * recipe target reachable from an insertion site — and then closes over local
 * resources transitively: a reachable local's initializer may read another
 * local. Resources used only by client-only attributes (or by other pruned
 * locals) are not declared.
 *
 * Deliberately conservative in one direction: an entry-local mapper name that
 * coincides with an outer local resource keeps the outer declaration.
 * Over-declaration reproduces the old bytes; under-declaration would be a
 * runtime ReferenceError. Evaluation order of the SURVIVING locals is the
 * authored order (the loop keeps the component.resources order).
 */
function ssrReachableLocalResourceNames(
  component: FunctionModelComponent,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  /**
   * ADR-0183 D-4: records the producer evaluates OUTSIDE the JSX tree — the
   * `signal`/`computed` derivations it creates inline. A setup local those
   * bodies read (a shared chrome-copy snapshot, a formatter input) is
   * server-reachable exactly as one the JSX reads is; without these seeds the
   * producer emitted the derivation and dropped the local it captures, which is
   * a runtime `undefined` at SSG.
   */
  extraSeeds: readonly LoweredExpressionRecord[] = [],
): ReadonlySet<string> {
  const localRecords = new Map<string, LoweredExpressionRecord>();
  for (const resource of component.resources) {
    // A `16b-REF` handle is a CLIENT-ONLY channel value (its `ref` attribute
    // never renders SSR bytes and its notification never runs on the server),
    // so it is never a server-reachable local. Its notification callback is not
    // a value the producer reads either.
    if (resource.kind !== 'local' || resource.recipeId !== null || resource.expression === null) {
      continue;
    }
    const record = records.get(resource.expression.id);
    if (record !== undefined) localRecords.set(resource.name, record);
  }
  const recipes = new Map(component.recipes.map((recipe) => [recipe.id, recipe] as const));
  const usedRecords = new Set<LoweredExpressionRecord>();
  const visitedNodes = new Set<FunctionModelNode>();
  const visitedRecipes = new Set<string>();
  const collect = (ref: FunctionExpressionRef | null | undefined): void => {
    if (ref === null || ref === undefined) return;
    const record = records.get(ref.id);
    if (record !== undefined) usedRecords.add(record);
  };
  const walkAttributes = (attributes: readonly FunctionModelAttribute[]): void => {
    for (const attribute of attributes) {
      if (attribute.kind !== 'dynamic') continue;
      if (CLIENT_ONLY_ATTRIBUTE_CHANNELS.has(attribute.channel)) continue;
      collect(attribute.expression);
    }
  };
  const walkNodes = (nodes: readonly FunctionModelNode[]): void => {
    for (const node of nodes) walkNode(node);
  };
  const walkRecipe = (recipeId: string): void => {
    if (visitedRecipes.has(recipeId)) return;
    visitedRecipes.add(recipeId);
    const recipe = recipes.get(recipeId);
    if (recipe !== undefined) walkNode(recipe.target);
  };
  const walkNode = (node: FunctionModelNode): void => {
    if (visitedNodes.has(node)) return;
    visitedNodes.add(node);
    if (node.kind === 'text') return;
    if (node.kind === 'fragment') {
      walkNodes(node.children);
      return;
    }
    if (node.kind === 'dynamic-text') {
      collect(node.expression);
      return;
    }
    if (node.kind === 'element') {
      walkAttributes(node.attributes);
      walkNodes(node.children);
      return;
    }
    if (node.kind === 'condition') {
      collect(node.test);
      const walkSelection = (steps: NonNullable<typeof node.guardSelection>['steps']): void => {
        for (const step of steps) {
          if (step.kind === 'locals') {
            for (const local of step.locals) collect(local.initializer);
          } else if (step.kind === 'test') {
            collect(step.test);
            walkSelection(step.then);
            walkSelection(step.otherwise);
          } else if (step.kind === 'switch') {
            collect(step.test);
            for (const clause of step.clauses) {
              collect(clause.test);
              walkSelection(clause.steps);
            }
          } else if (step.kind === 'block') {
            walkSelection(step.steps);
          }
        }
      };
      if (node.guardSelection !== undefined) walkSelection(node.guardSelection.steps);
      for (const test of node.andTests ?? []) collect(test);
      for (const local of [...(node.consequentLocals ?? []), ...(node.alternateLocals ?? [])]) {
        collect(local.initializer);
        for (const assignment of local.assignments ?? []) collect(assignment);
      }
      walkNodes(node.consequent);
      if (node.alternate !== null) walkNodes(node.alternate);
      return;
    }
    if (node.kind === 'list') {
      collect(node.items);
      if (node.key !== null) collect(node.key);
      walkNodes(node.template);
      return;
    }
    if (node.kind === 'component-ref') {
      walkAttributes(node.props);
      for (const operand of node.spreadProps ?? []) {
        if (operand.kind === 'spread') collect(operand.expression);
      }
      if (node.childrenRecipeId !== null) walkRecipe(node.childrenRecipeId);
      return;
    }
    if (node.kind === 'insertion-site') walkRecipe(node.recipeId);
  };
  walkNodes(component.roots);
  for (const record of extraSeeds) usedRecords.add(record);

  // Transitive closure over the local initializers the server output reads.
  const reachable = new Set<string>();
  const queue: LoweredExpressionRecord[] = [...usedRecords];
  const seen = new Set<LoweredExpressionRecord>(queue);
  while (queue.length > 0) {
    const record = queue.pop()!;
    for (const read of record.reads) {
      const localRecord = localRecords.get(read.name);
      if (localRecord === undefined) continue;
      reachable.add(read.name);
      if (!seen.has(localRecord)) {
        seen.add(localRecord);
        queue.push(localRecord);
      }
    }
  }
  return reachable;
}

/**
 * Emit `<Name>__ssr(props, host)` for a component with at least one admitted
 * dynamic slot. Returns null when the shape is outside the slice (for example
 * a condition, list, component reference, insertion site or property channel);
 * diagnostics are returned as a failed emission so the module fails closed the
 * same way mount/claim failures do. Void elements are admitted: they emit the
 * start tag and attributes only.
 */
export function emitDynamicSsrFunction(
  file: string,
  component: FunctionModelComponent,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  componentByName: ReadonlyMap<string, FunctionModelComponent>,
  emission: LeafEmissionContext,
  slots: SlotAnchors | null,
  /** ADR-0183 D-4: this body is the element root's producer (see `EmitState`). */
  elementRootBinding: boolean,
  crossModuleChildren: boolean,
  helpers: EmissionHelpers,
  /**
   * The expression this producer's props parameter is bound to, or null for the
   * raw caller record. The generated-element lane supplies it when NO other
   * carrier resolves the declared rows before the producer is called.
   */
  ssrPropsSource: string | null = null,
): SsrEmission | null {
  const propsName = component.propsParam;
  const composition = treeHasComposition(component.roots);
  const state = createEmitState(component, file, componentByName, emission, helpers, 'ssr');
  const projectsChildren = state.ssrChildrenRenderVar !== null;
  state.crossModuleChildren = crossModuleChildren;
  if (elementRootBinding) state.elementRootBinding = true;
  if (!assertTextBoundaryContext(state, component.roots)) return failedSsr(state);
  collectPropsPatternLocals(state, component, records);
  const scoped = emitPropsPattern(state);
  const usesContext = componentUsesContextIntrinsic(component);
  // `16b-CTX` SERVER side: the render's owner scope is a PARAMETER of this
  // producer call (or a fresh scope created here for the module root). It is
  // declared before any consumer/provider line so the emitted body reads exactly
  // one scope, and it is never module state — two concurrent renders cannot see
  // each other's providers (see `CompiledContextService.forRender`). A component
  // that only FORWARDS a scope to a context-using child still declares one: that
  // is the server image of "every component reference is one owner".
  if (componentNeedsSsrContextScope(component, componentByName)) emitSsrContextScope(state);
  // Providers publish BEFORE consumers resolve, so a component that both
  // provides and consumes reads its OWN value — the same ordering the client's
  // retained setup factory uses.
  if (usesContext) emitContextProviders(state, component.contextProviders, records);
  // Only locals the server output actually (transitively) evaluates are
  // declared. A client-only handler/ref helper must not make `__ssr` request a
  // callable it never reads; surviving locals keep their authored order.
  // ADR-0183 D-4: the derived nodes' own bodies are evaluated here too, so the
  // reachability closure is seeded with them.
  const conditions = setupConditions(state, records);
  const reachableLocalResources = ssrReachableLocalResourceNames(component, records, [
    ...conditions.map(({ record }) => record),
    ...(elementRootBinding ? component.resources : [])
      .filter(
        (resource) =>
          (resource.kind === 'signal' || resource.kind === 'computed') &&
          resource.expression !== null,
      )
      .map((resource) => records.get(resource.expression!.id))
      .filter((record): record is LoweredExpressionRecord => record !== undefined),
  ]);
  for (const resource of withSetupConditions(component.resources, conditions)) {
    if (resource.kind === 'setup-condition') {
      emitSetupCondition(state, resource);
      continue;
    }
    if (!IDENTIFIER_PATTERN.test(resource.name) || resource.name.startsWith(INTERNAL_PREFIX)) {
      continue;
    }
    // A client listener can capture useHost() without rendering it. Only
    // declareReads can tell whether a server expression needs the element.
    if (resource.kind === 'host') continue;
    // `useFormInternals()` is a CLIENT-only element capability: there is no
    // ElementInternals during SSR. A client handler may capture it without the
    // render body reading it; a render-time read fails closed through the
    // ordinary missing-binding gate.
    if (resource.kind === 'internals') continue;
    if (resource.kind === 'ref') {
      // `16b-REF`: the handle exists on the CLIENT only. The `ref` channel
      // renders no SSR bytes and its notification never runs on the server, so
      // the producer neither builds the handle nor evaluates the callback —
      // exactly the phase-labelled setup-pruning rule the plain `ref` channel
      // already follows for client-only setup locals.
      state.localResources.add(resource.name);
      continue;
    }
    if (resource.kind === 'context') {
      // `16b-CTX`: a consumer is resolved AT RENDER TIME from the nearest
      // provider the render's owner scope can see, so the producer builds the
      // SAME consumer-local signal the client builds — with the PROVIDED value
      // instead of the declared default. The signal is written synchronously by
      // `use` (render mode has no connection and no later write), which is what
      // makes the server bytes and the claimed value provably the same rule.
      if (resource.expression === null) continue;
      const record = recordFor(state, resource.expression, records);
      if (record === null || !declareReads(state, record)) return failedSsr(state);
      state.localResources.add(resource.name);
      emitSetupBinding(state, {
        name: resource.name,
        kind: 'context',
        record,
        span: resource.span,
      });
      continue;
    }
    if (resource.kind === 'local') {
      if (resource.recipeId !== null || resource.expression === null) continue;
      // Recognized as a local for read classification even when pruned, so a
      // miss would fail as a missing declaration instead of a fake binding.
      state.localResources.add(resource.name);
      if (resource.mutable !== true && !reachableLocalResources.has(resource.name)) continue;
      const record = recordFor(state, resource.expression, records);
      if (record === null || !declareReads(state, record)) return failedSsr(state);
      emitSetupBinding(state, {
        name: resource.name,
        kind: 'local',
        ...(resource.mutable === true ? { mutable: true } : {}),
        record,
        span: resource.span,
      });
      continue;
    }
    // ADR-0183 D-4: the server has no bindings channel and must not acquire one
    // (a per-render, no-graph contract), so a `signal`/`computed` resource is
    // CREATED here and the producer reads it as a local. This is what keeps one
    // component working in both phases instead of only after hydration.
    if ((resource.kind === 'signal' || resource.kind === 'computed') && state.elementRootBinding) {
      if (resource.expression === null) {
        state.hostBindings.add(resource.name);
        state.requiredBindings.add(resource.name);
        continue;
      }
      const record = recordFor(state, resource.expression, records);
      if (record === null || !declareReads(state, record)) return failedSsr(state);
      state.localResources.add(resource.name);
      pushParts(
        state,
        [
          resource.kind === 'computed'
            ? `const ${resource.name} = ${state.helpers.use('computed')}(`
            : `const ${resource.name} = ${state.helpers.use('signal')}((`,
          { record },
          resource.kind === 'computed' ? ');' : '));',
        ],
        resource.span,
      );
      continue;
    }
    state.hostBindings.add(resource.name);
    state.requiredBindings.add(resource.name);
  }
  if (state.diagnostics.length > 0) return failedSsr(state);
  // Mount reads `props.children` once before the roots and fails closed when
  // the host supplied no recipe (M06b2a). The server root instance has the
  // same boundary: it has no children renderer, so a children projection must
  // not render nothing. A component reference supplies the renderer instead.
  if (projectsChildren) {
    push(
      state,
      `if (${SSR_CHILDREN_RENDER} === null) throw new ${state.helpers.global('Error')}("OEIR_LEAF_MISSING_CHILDREN: component '<${component.name}>' projects props.children but the server instance was given no children renderer");`,
      component.span,
    );
  }
  if (composition) {
    // One local render function per referenced recipe (reusable JSX value or
    // children recipe), then calls at every projection. Same recipe twice =
    // one function, two calls; this is not a second AST and not serialized JSON.
    if (!emitSsrRecipeHelpers(state, records)) {
      return state.diagnostics.length > 0 ? failedSsr(state) : null;
    }
  }
  const outVar = nextName(state, 'out');
  push(state, `const ${outVar} = [];`);
  if (
    !ssrWalk(
      state,
      component.roots,
      outVar,
      !emission.inheritedNamespace.has(`c:${component.name}`),
      records,
      slots,
    )
  ) {
    return state.diagnostics.length > 0 ? failedSsr(state) : null;
  }
  push(state, `return ${outVar}.join("");`);
  if (scoped) push(state, '}');
  if (state.diagnostics.length > 0) return failedSsr(state);

  // A composition body is reachable from two call sites (the exported wrapper
  // and a component reference that must pass a children renderer), so it
  // lives in one module-local helper. The exported interface keeps its
  // existing M08-1b `(props, host)` shape; the helper name never leaves the
  // generated module (no cross-module/A17 ABI).
  //
  // `16b-CTX`: a producer whose SUBTREE uses context also takes the render scope
  // as a trailing parameter, so the scope rides the call graph and is never
  // module state (two concurrent renders stay independent). A producer that
  // neither provides, consumes nor references a context user keeps its exact
  // pre-`16b-CTX` signature and bytes.
  const needsScope = componentNeedsSsrContextScope(component, componentByName);
  const scopeParam = needsScope ? `, ${SSR_CONTEXT_PARAM}` : '';
  const prologue: string[] = composition
    ? [
        `function ${SSR_HELPER_PREFIX}${component.name}(${MOUNT_PROPS}, ${MOUNT_HOST}, ${SSR_CHILDREN_RENDER}${scopeParam}) {`,
      ]
    : [
        `export function ${component.name}${SSR_SUFFIX}(${MOUNT_PROPS}, ${MOUNT_HOST}${scopeParam}) {`,
      ];
  if (propsName !== null) {
    prologue.push(`  const ${propsName} = ${ssrPropsSource ?? MOUNT_PROPS};`);
    state.requiredProps.add(propsName);
  }
  emitHostBindings(state, prologue);
  // A18-06: the cross-module side of the children channel. A caller-owned
  // children renderer rides the props record the parent's SSR producer builds
  // (`props.children`), because the frozen entry's `ssr(props, host)` signature
  // is ABI v1 (ADR-0186 D-4) and must not gain a third phase argument. An island
  // root has no caller, so it keeps the shipped `null` renderer and the
  // OEIR_LEAF_MISSING_CHILDREN guard fires exactly as before.
  const childrenRenderer =
    crossModuleChildren && projectsChildren ? `${MOUNT_PROPS}.children ?? null` : 'null';
  const wrapper: string[] = composition
    ? [
        `export function ${component.name}${SSR_SUFFIX}(${MOUNT_PROPS}, ${MOUNT_HOST}${scopeParam}) {`,
        `  return ${SSR_HELPER_PREFIX}${component.name}(${MOUNT_PROPS}, ${MOUNT_HOST}, ${childrenRenderer}${needsScope ? `, ${SSR_CONTEXT_PARAM}` : ''});`,
        '}',
        '',
      ]
    : [];
  const shift = fragmentLineCount(prologue);
  return {
    lines: [...prologue, ...state.lines, '}', ...wrapper],
    diagnostics: [],
    segments: shiftGeneratedLines(state.segments, shift),
    placements: shiftGeneratedLines(state.placements, shift),
  };
}

/**
 * Claim-time composition: component references, reusable-JSX insertions,
 * `{props.children}` projections, and the claim-time recipe table.
 *
 * Split from `claim-emission.ts` (Alpha18 L1). The mount-time recipe's
 * definition owner is the mount scope, which claim disposes before adoption, so
 * claim needs its own recipe objects: `emitClaimTimeRecipes` builds them and the
 * reference/insertion sites open independent projections with them.
 *
 * Re-enters the claim walk through its injected `ClaimNodeWalk` for a
 * component reference's props children (see `claim-walk-contract.ts`).
 */

import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import {
  type FunctionExpressionRef,
  type FunctionModelInsertionSite,
  type FunctionModelChildrenProjection,
  type FunctionModelComponentRef,
  type FunctionModelComponent,
} from '../../semantic-core/function-frontend.ts';
import { type IrSpan } from '../types.ts';
import {
  INTERNAL_PREFIX,
  type EmitState,
  nextName,
  pushParts,
  push,
  type SpanLike,
  IDENTIFIER_PATTERN,
  diag,
  recordFor,
  declareReads,
  dependencyNames,
  CLAIM_SUFFIX,
  MOUNT_SCOPE,
  externalComponentContextOf,
  externalComponentOf,
  registerExternalComponentUse,
} from './emission.ts';
import { emitComponentRefProps } from './component-ref-props.ts';
import { crossModuleChildrenRecipeIds } from './children-channel.ts';
import { UNKNOWN_COMPONENT_DIAGNOSTIC_CODE } from '../../semantic-core/diagnostics/index.ts';
import {
  textSlotOrdinals,
  normalizeTextRuns,
  referencedRecipeIds,
  type ClaimContext,
  nodeClaimable,
  assertTextBoundaryContext,
} from './structure.ts';
import {
  siteKeyLiteral,
  LEAF_SETUP_SUFFIX,
  childHostElementField,
  childPropertyChangeField,
  childErrorBoundaryField,
  childContextField,
  childErrorReportField,
  retainedTransactionField,
} from './instance-emission.ts';
import {
  CLAIM_ACTIVATION,
  claimError,
  emitClaimActivationCapture,
  emitClaimActivationDrain,
  emitClaimOwnerFinally,
  emitClaimQueueInit,
  emitPhase2Steps,
} from './claim-cursor.ts';
import { emitClaimHtmlNamespace } from './claim-node-write.ts';
import { type ClaimNodeWalk } from './claim-walk-contract.ts';

function emitClaimCollectedList(state: EmitState, listExpr: string, collect: boolean): void {
  if (!collect || state.claimAdoptedVar === null) return;
  const child = nextName(state, 'child');
  push(state, `for (const ${child} of ${listExpr}) ${state.claimAdoptedVar}.push(${child});`);
}

/**
 * One reusable-JSX insertion during claim. The recipe claim adopts its own
 * nodes from the active cursor; this call only opens an independent projection.
 */
export function emitClaimInsertion(
  state: EmitState,
  node: FunctionModelInsertionSite,
  parentExpr: string,
  collect: boolean,
): void {
  const recipeVar = state.recipeVars.get(node.recipeId);
  if (recipeVar === undefined) {
    diag(
      state,
      'OEIR_LEAF_MISSING_RECIPE',
      `insertion site '${node.recipeId}' has no claim-time recipe`,
      node.span,
    );
    return;
  }
  state.usesClaimRecipe = true;
  const projection = nextName(state, 'projection');
  push(
    state,
    `const ${projection} = claimRecipe(${state.scopeVar}, ${recipeVar}, ${parentExpr});`,
    node.span,
  );
  emitClaimCollectedList(state, `${projection}.nodes`, collect);
}

/** One `{props.children}` site. The caller-supplied recipe owns the node shape. */
export function emitClaimChildrenProjection(
  state: EmitState,
  node: FunctionModelChildrenProjection,
  parentExpr: string,
  collect: boolean,
): void {
  const recipeVar = state.childrenRecipeVar;
  if (recipeVar === null) {
    diag(
      state,
      'OEIR_LEAF_MISSING_CHILDREN',
      'children projection has no claim-level `props.children` recipe read',
      node.span,
    );
    return;
  }
  state.usesClaimRecipe = true;
  const projection = nextName(state, 'childrenProjection');
  // A18-06: the caller-owned recipe's claim body walks THIS module's range, but
  // it lives in the caller's module scope, so it cannot read this module's claim
  // cursor. Hand it the live cursor OBJECT (not a copy): the caller's closure
  // seeds its own module cursor with it, advances it in place, and the object is
  // the same one this walk continues from — the adopted children keep the
  // server bytes' node identity and the child's following siblings still claim
  // at the right positions.
  push(
    state,
    `const ${projection} = claimRecipe(${state.scopeVar}, ${recipeVar}, ${parentExpr}${state.crossModuleChildren ? ', __oe_claimCursor' : ''});`,
    node.span,
  );
  emitClaimCollectedList(state, `${projection}.nodes`, collect);
}

/**
 * Claim one CROSS-MODULE component reference (B2 / ADR-0185 D-4).
 *
 * The imported entry's claim cannot share this module's claim globals, so the
 * parent passes its OWN live cursor position and the entry returns the
 * continuation: `claim(scope, props, host, parent, start) → [nodes, next]`.
 * Everything else is the module-local claim's contract — fresh child scope,
 * per-read props, `dispose(false)` on a throwing claim so borrowed DOM stays,
 * range cleanup registered on the child scope — with one difference stated
 * here: the entry owns and drains its own module's activation queue for the
 * range before returning, so the parent's queue never names a child-module
 * binding.
 */
function emitClaimExternalComponentRef(
  state: EmitState,
  node: FunctionModelComponentRef,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  parentExpr: string,
  collect: boolean,
  cursor: string,
): void {
  const span: IrSpan = node.span;
  const external = externalComponentOf(state.component, node.name);
  if (external === undefined) {
    diag(
      state,
      UNKNOWN_COMPONENT_DIAGNOSTIC_CODE,
      `component '<${node.name}>' is not declared in this module (external components are M06b2)`,
      span,
    );
    return;
  }
  // A18-06 children channel across modules: the claim-time children recipe the
  // module-local path builds, passed in the same `props.children` slot. Its
  // claim body accepts THIS module's cursor object (see `emitClaimTimeRecipes`),
  // so the adopted children range continues exactly where the child's own walk
  // is standing and the node identity is the server bytes' (no re-creation).
  if (node.childrenRecipeId === null && external.projectsChildren) {
    diag(
      state,
      'OEIR_LEAF_MISSING_CHILDREN',
      `component '<${node.name}>' projects props.children but this reference passes no JSX children; every projection needs a children recipe`,
      span,
    );
    return;
  }
  const childrenRecipeVar =
    node.childrenRecipeId === null ? null : (state.recipeVars.get(node.childrenRecipeId) ?? null);
  if (node.childrenRecipeId !== null && childrenRecipeVar === null) {
    diag(
      state,
      'OEIR_LEAF_MISSING_RECIPE',
      `children recipe '${node.childrenRecipeId}' of '<${node.name}>' has no claim-time recipe`,
      span,
    );
    return;
  }
  const props = emitComponentRefProps(state, node, records, state.hostVar, childrenRecipeVar);
  if (props === null) return;
  registerExternalComponentUse(state.component, external);
  const id = state.counter.value++;
  const hostVar = `${INTERNAL_PREFIX}childHost${id}`;
  const scopeVar = `${INTERNAL_PREFIX}childScope${id}`;
  const nodesVar = `${INTERNAL_PREFIX}childNodes${id}`;
  const resultVar = `${INTERNAL_PREFIX}childClaimResult${id}`;
  push(
    state,
    `const ${hostVar} = { bindings: ${state.hostVar}.bindings, propDeps: ${props.depList} };`,
    span,
  );
  push(state, `const ${scopeVar} = ${state.scopeVar}.child();`, span);
  push(state, `let ${nodesVar};`);
  push(state, 'try {');
  state.indent += 1;
  push(
    state,
    `const ${resultVar} = ${external.alias}.claim(${scopeVar}, ${props.propsExpr}, ${hostVar}, ${parentExpr}, ${cursor}.node);`,
    span,
  );
  push(state, `${nodesVar} = ${resultVar}[0];`);
  push(state, `${cursor}.node = ${resultVar}[1];`);
  state.indent -= 1;
  push(state, `} catch (error) { ${scopeVar}.dispose(false); throw error; }`);
  push(state, `${scopeVar}.addRangeCleanup(() => removeNodes(${nodesVar}));`);
  emitClaimCollectedList(state, nodesVar, collect);
}

/**
 * Claim one component reference in authored position. Mirrors the mount's
 * child scope and per-read props, but adopts existing nodes and rolls a
 * throwing claim back with `dispose(false)` so borrowed DOM stays.
 */
export function emitClaimComponentRef(
  state: EmitState,
  node: FunctionModelComponentRef,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  parentExpr: string,
  collect: boolean,
  cursor: string,
): void {
  const span: IrSpan = node.span;
  const target = state.componentByName.get(node.name);
  if (target === undefined) {
    // A tag resolved to a host-admitted recipe module is the B2 cross-module
    // reference; a tag that is neither local nor resolved keeps its authored
    // refusal here (the claimability walk already returned false for it, so
    // this is the defensive path for a malformed model).
    emitClaimExternalComponentRef(state, node, records, parentExpr, collect, cursor);
    return;
  }
  const childrenRecipeVar =
    node.childrenRecipeId === null ? null : (state.recipeVars.get(node.childrenRecipeId) ?? null);
  if (node.childrenRecipeId !== null && childrenRecipeVar === null) {
    diag(
      state,
      'OEIR_LEAF_MISSING_RECIPE',
      `children recipe '${node.childrenRecipeId}' of '<${node.name}>' has no claim-time recipe`,
      span,
    );
    return;
  }
  const admitted: Array<
    | { readonly kind: 'static'; readonly name: string; readonly value: string }
    | {
        readonly kind: 'dynamic';
        readonly name: string;
        readonly expression: FunctionExpressionRef;
        readonly span: SpanLike;
      }
  > = [];
  for (const attribute of node.props) {
    if (attribute.name === 'key' || attribute.name === 'children') continue;
    admitted.push(attribute);
  }
  const id = state.counter.value++;
  const propsVar = `${INTERNAL_PREFIX}childProps${id}`;
  // 16b-LC retained-child: the claim mirror of the mount site. The same authored span yields
  // the same site key, the retained record is reused (setup never re-runs) and
  // the per-connect claim scope stays parented on the structural owner.
  const retained = state.retention !== null && state.retention.retainedRefs.has(node);
  const hostVar = `${INTERNAL_PREFIX}childHost${id}`;
  const scopeVar = `${INTERNAL_PREFIX}childScope${id}`;
  const nodesVar = `${INTERNAL_PREFIX}childNodes${id}`;
  const setupHostVar = `${INTERNAL_PREFIX}childSetupHost${id}`;
  const instanceVar = `${INTERNAL_PREFIX}childInstance${id}`;
  const failureVar = `${INTERNAL_PREFIX}childFailure${id}`;
  const propDeps = new Set<string>();
  let needsParentProps = false;
  type ResolvedProp =
    | { readonly kind: 'static'; readonly name: string; readonly value: string }
    | {
        readonly kind: 'dynamic';
        readonly name: string;
        readonly record: LoweredExpressionRecord;
        readonly span: SpanLike;
      };
  const resolved: ResolvedProp[] = [];
  for (const prop of admitted) {
    if (prop.kind === 'static') {
      resolved.push(prop);
      continue;
    }
    const record = recordFor(state, prop.expression, records);
    if (record === null || !declareReads(state, record)) return;
    const dependencies = dependencyNames(state, record);
    if (dependencies === null) return;
    for (const dependency of dependencies) {
      if (dependency.fromProps) needsParentProps = true;
      else propDeps.add(dependency.name);
    }
    resolved.push({ kind: 'dynamic', name: prop.name, record, span: prop.span });
  }
  if (resolved.length > 0 || childrenRecipeVar !== null) {
    push(state, `const ${propsVar} = {`, span);
    state.indent += 1;
    if (childrenRecipeVar !== null) push(state, `children: ${childrenRecipeVar},`, span);
    for (const prop of resolved) {
      if (prop.kind === 'static') {
        const key = IDENTIFIER_PATTERN.test(prop.name) ? prop.name : JSON.stringify(prop.name);
        push(state, `${key}: ${JSON.stringify(prop.value)},`);
        continue;
      }
      const key = IDENTIFIER_PATTERN.test(prop.name) ? prop.name : JSON.stringify(prop.name);
      pushParts(state, [`get ${key}() { return (`, { record: prop.record }, '); },'], prop.span);
    }
    state.indent -= 1;
    push(state, '};');
  }
  const depParts = [...propDeps];
  if (needsParentProps) depParts.push(`...${state.hostVar}.propDeps`);
  const propsExpr = resolved.length > 0 || childrenRecipeVar !== null ? propsVar : '{}';
  const depList = `[${depParts.join(', ')}]`;

  if (!retained) {
    push(
      state,
      `const ${hostVar} = { bindings: ${state.hostVar}.bindings, propDeps: ${depList} };`,
      span,
    );
    push(state, `const ${scopeVar} = ${state.scopeVar}.child();`, span);
    push(state, `let ${nodesVar};`);
    push(state, 'try {');
    state.indent += 1;
    push(
      state,
      `${nodesVar} = ${node.name}${CLAIM_SUFFIX}(${scopeVar}, ${propsExpr}, ${hostVar}, ${parentExpr});`,
      span,
    );
    state.indent -= 1;
    push(state, `} catch (error) { ${scopeVar}.dispose(false); throw error; }`);
    push(state, `${scopeVar}.addRangeCleanup(() => removeNodes(${nodesVar}));`);
    emitClaimCollectedList(state, nodesVar, collect);
    return;
  }

  // Retained claim site: one retain per mount/claim pair, SAME site key and
  // SAME structural-owner parenting as the mount site (B1). The setup factory
  // reuses the mount-time record, so the claim does not re-evaluate setup.
  const siteKey = siteKeyLiteral(span);
  const setupScopeVar = `${INTERNAL_PREFIX}setupScope${id}`;
  const setupCall = state.retention!.setupBodies.has(node.name)
    ? `(${setupScopeVar}) => ${node.name}${LEAF_SETUP_SUFFIX}(${setupScopeVar}, ${propsExpr}, ${setupHostVar})`
    : `() => ({})`;
  push(
    state,
    `const ${setupHostVar} = { bindings: ${state.hostVar}.bindings, propDeps: ${depList}${childHostElementField(state, node)}${childPropertyChangeField(state, node)}${childErrorBoundaryField(state, node)}${childContextField(state, node)} };`,
    span,
  );
  push(
    state,
    `const ${instanceVar} = retainChildInstance(${state.hostVar}.instance, ${siteKey}, ${state.scopeVar}, ${setupCall});`,
    span,
  );
  push(state, `const ${scopeVar} = ${state.scopeVar}.child();`, span);
  push(
    state,
    `const ${hostVar} = { bindings: ${setupHostVar}.bindings, propDeps: ${setupHostVar}.propDeps, instance: ${instanceVar}.scope, setup: ${instanceVar}.record${childHostElementField(state, node)}${childErrorReportField(state, node)}${childContextField(state, node)}${retainedTransactionField(state, node.name)} };`,
    span,
  );
  push(state, `let ${nodesVar};`);
  push(state, 'try {');
  state.indent += 1;
  push(
    state,
    `${nodesVar} = ${node.name}${CLAIM_SUFFIX}(${scopeVar}, ${propsExpr}, ${hostVar}, ${parentExpr});`,
    span,
  );
  state.indent -= 1;
  // B2 cleanup-first claim rollback: borrowed DOM stays (`dispose(false)`), the
  // ledger entry is released second, both always attempted and the original
  // construction error wins when both cleanups are clean.
  push(state, `} catch (error) {`);
  state.indent += 1;
  push(state, `let ${failureVar} = null;`);
  push(state, `try { ${scopeVar}.dispose(false); } catch (failure) { ${failureVar} = failure; }`);
  push(
    state,
    `try { releaseChildInstance(${state.hostVar}.instance, ${siteKey}); } catch (failure) { ${failureVar} ??= failure; }`,
  );
  push(state, `throw ${failureVar} ?? error;`);
  state.indent -= 1;
  push(state, `}`);
  push(state, `${scopeVar}.addRangeCleanup(() => removeNodes(${nodesVar}));`);
  emitClaimCollectedList(state, nodesVar, collect);
}

/**
 * The claimability context for one component body. It reads the module-wide
 * cross-module table the generator registered (B2), so an imported reference is
 * claimable on the same terms a module-local one is and no call site has to
 * thread a new parameter through the emitter signatures.
 */
export function claimContextFor(
  component: FunctionModelComponent,
  componentByName: ReadonlyMap<string, FunctionModelComponent>,
): ClaimContext {
  const external = externalComponentContextOf(component);
  return {
    componentByName,
    stack: new Set(),
    ...(external === undefined ? {} : { externalComponents: external.byName }),
  };
}

/**
 * Claim-time recipes. The mount-time recipe's definition owner is the mount
 * scope, which claim disposes before adoption, so lineage would reject it.
 * These objects exist only so `claimRecipe` can open an independent projection;
 * calling `mount` on them is a coded mismatch, not a second mount.
 */
export function emitClaimTimeRecipes(
  state: EmitState,
  file: string,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  walk: ClaimNodeWalk,
): void {
  const referenced = referencedRecipeIds(state.component);
  if (referenced.size === 0) return;
  const ctx: ClaimContext = claimContextFor(state.component, state.componentByName);
  const crossModuleChildren = crossModuleChildrenRecipeIds(state.component);
  for (const recipe of state.component.recipes) {
    if (state.diagnostics.length > 0) return;
    if (!referenced.has(recipe.id)) continue;
    if (!nodeClaimable(recipe.target, state.component, ctx)) {
      diag(
        state,
        'OEIR_LEAF_UNSUPPORTED_NODE',
        `recipe '${recipe.id}' is outside the M07-1 claim slice`,
        recipe.span,
      );
      return;
    }
    const outerOrdinals = state.textOrdinals;
    const preparedTarget = normalizeTextRuns([recipe.target]);
    state.textOrdinals = textSlotOrdinals(preparedTarget);
    if (!assertTextBoundaryContext(state, preparedTarget)) {
      state.textOrdinals = outerOrdinals;
      return;
    }
    const recipeVar = nextName(state, 'claimRecipe');
    state.recipeVars.set(recipe.id, recipeVar);
    const scopeParam = nextName(state, 'recipeScope');
    const propsParam = nextName(state, 'recipeProps');
    const parentParam = nextName(state, 'recipeParent');
    const adoptedVar = nextName(state, 'adopted');
    push(state, `const ${recipeVar} = createRecipe({`, recipe.span);
    state.indent += 1;
    push(state, `definitionOwner: ${MOUNT_SCOPE},`);
    push(
      state,
      `source: ${JSON.stringify(`${file}#${state.component.name}:${recipe.id.replace(/^#/, '')}`)},`,
    );
    state.usesLeafClaimMismatch = true;
    push(state, `mount() { throw ${claimError('claim-time recipe has no mount', recipe.span)}; },`);
    // A cross-module children recipe accepts the caller's live cursor object so
    // the walk starts at the caller's position and the caller's own cursor keeps
    // advancing (the object is shared, not copied). The restore below returns
    // this module's cursor to whatever it was before the external walk.
    const cursorParam = crossModuleChildren.has(recipe.id) ? nextName(state, 'recipeCursor') : null;
    const savedCursorVar = cursorParam === null ? null : nextName(state, 'savedCursor');
    push(
      state,
      `claim(${scopeParam}, ${propsParam}, ${parentParam}${cursorParam === null ? '' : `, ${cursorParam}`}) {`,
      recipe.span,
    );
    state.indent += 1;
    if (cursorParam !== null && savedCursorVar !== null) {
      push(state, `const ${savedCursorVar} = __oe_claimCursor;`);
      push(
        state,
        `if (${cursorParam} !== undefined && ${cursorParam} !== null) __oe_claimCursor = ${cursorParam};`,
      );
    }
    const outerScope = state.scopeVar;
    const outerAdopted = state.claimAdoptedVar;
    const outerActivation = state.claimActivationVar;
    state.scopeVar = scopeParam;
    state.claimAdoptedVar = adoptedVar;
    // This claim is either a top-level claim (it owns and drains the queue) or
    // part of an enclosing verify walk (it appends to that owner's queue). It
    // must never flush before the enclosing root structure check.
    state.claimActivationVar = CLAIM_ACTIVATION;
    const phase2: Array<() => void> = [];
    const activationSteps = emitClaimQueueInit(state, parentParam);
    push(state, `const ${adoptedVar} = [];`);
    push(state, 'try {');
    state.indent += 1;
    // A claim-time recipe body is emitted inside the claim chunk but it is a
    // reusable-JSX body, not the root retaining body: no ledger text and no
    // release text may be emitted inside it.
    state.claimTimeRecipeDepth += 1;
    emitClaimHtmlNamespace(state, parentParam, '/', recipe.span);
    walk(
      state,
      [recipe.target],
      '__oe_claimCursor',
      '',
      records,
      phase2,
      (name) => {
        push(state, `${adoptedVar}.push(${name});`);
      },
      (name, condition) => {
        push(state, `if (${condition}) ${adoptedVar}.push(${name});`);
      },
      parentParam,
      true,
    );
    state.usesLeafClaimMismatch = true;
    push(
      state,
      `if (__oe_cursorOwned && __oe_claimCursor.node !== null) throw ${claimError('extra node at /', recipe.span)};`,
    );
    emitPhase2Steps(state, phase2);
    emitClaimActivationCapture(state, activationSteps);
    state.indent -= 1;
    emitClaimOwnerFinally(
      state,
      savedCursorVar === null ? undefined : `__oe_claimCursor = ${savedCursorVar};`,
    );
    emitClaimActivationDrain(state, activationSteps);
    state.claimTimeRecipeDepth -= 1;
    push(state, `return ${adoptedVar};`);
    state.scopeVar = outerScope;
    state.claimAdoptedVar = outerAdopted;
    state.claimActivationVar = outerActivation;
    state.indent -= 1;
    push(state, '},');
    state.indent -= 1;
    push(state, '});');
    state.textOrdinals = outerOrdinals;
  }
}

/** Emit module-local and cross-module function-component references. */
import { type SinkEntry } from './mount-sink.ts';

import { type FunctionModelComponentRef } from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { UNKNOWN_COMPONENT_DIAGNOSTIC_CODE } from '../../semantic-core/diagnostics/index.ts';
import { type IrSpan } from '../types.ts';
import {
  type EmitState,
  push,
  INTERNAL_PREFIX,
  diag,
  externalComponentOf,
  registerExternalComponentUse,
  MOUNT_SUFFIX,
} from './emission.ts';
import { emitComponentRefProps } from './component-ref-props.ts';
import { componentProjectsChildren } from './structure.ts';
import { localComponentAcceptsReference } from './structure-claimability.ts';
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

/**
 * B2 / ADR-0185 D-2/D-4 — one CROSS-MODULE function-component reference.
 *
 * The parent imports the child recipe module's frozen entry and calls the SAME
 * mount phase a module-local reference calls, with the same ownership mapping:
 * a fresh child scope parented on the current one, the parent-provided bindings
 * plus the defining-scope dependency list on the host record, the range cleanup
 * registered before the nodes are appended, and `dispose(true)` on a throwing
 * child before the original error escapes. Nothing is retained here: the child's
 * resources are its own module's business and the B2 slice admits only the
 * static leaf grammar.
 *
 * The identity (resolved module id + export name) is the host resolver's fact;
 * this emitter only records the use, so the module header emits one import row.
 */
function emitExternalComponentRef(
  state: EmitState,
  node: FunctionModelComponentRef,
  sink: SinkEntry[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): void {
  const span: IrSpan = node.span;
  const external = externalComponentOf(state.component, node.name);
  if (external === undefined) {
    diag(
      state,
      UNKNOWN_COMPONENT_DIAGNOSTIC_CODE,
      `cannot resolve component '<${node.name}>': declare a function component in this module or import one admitted by the build`,
      span,
    );
    return;
  }
  if (node.childrenRecipeId !== null && state.recipeDepth > 0) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_CHILDREN',
      `children on '<${node.name}>' inside a reusable JSX value body are outside the M06b2a slice: the children recipe would be created once per component mount, but its definition owner is the recipe instance scope (created per insertion)`,
      span,
    );
    return;
  }
  if (state.recipeDepth > 0) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_COMPONENT',
      `cross-module component '<${node.name}>' inside a reusable JSX value body is outside the B2 slice`,
      span,
    );
    return;
  }
  // A18-06 children channel across modules: the same `props.children` recipe
  // slot the module-local path passes. The recipe object (definition owner +
  // mount) is caller-owned data; the child's generated body only inserts it.
  if (node.childrenRecipeId === null && !node.forwardsChildren && external.projectsChildren) {
    diag(
      state,
      'OEIR_LEAF_MISSING_CHILDREN',
      `component '<${node.name}>' projects props.children but this reference passes no JSX children; every projection needs a children recipe`,
      span,
    );
    return;
  }
  const childrenRecipeVar = node.forwardsChildren
    ? state.childrenRecipeVar
    : node.childrenRecipeId === null
      ? null
      : (state.recipeVars.get(node.childrenRecipeId) ?? null);
  if (node.childrenRecipeId !== null && childrenRecipeVar === null) {
    diag(
      state,
      'OEIR_LEAF_MISSING_RECIPE',
      `children recipe '${node.childrenRecipeId}' of '<${node.name}>' has no emitted recipe (it is not reachable from any admitted root)`,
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
  push(
    state,
    `const ${hostVar} = { bindings: ${state.hostVar}.bindings, ${props.hostFields} };`,
    span,
  );
  push(state, `const ${scopeVar} = ${state.scopeVar}.child();`, span);
  push(state, `let ${nodesVar};`);
  push(state, 'try {');
  state.indent += 1;
  props.activate?.(scopeVar);
  push(
    state,
    `${nodesVar} = ${external.alias}.mount(${scopeVar}, ${props.propsExpr}, ${hostVar});`,
    span,
  );
  state.indent -= 1;
  push(state, `} catch (error) { ${scopeVar}.dispose(true); throw error; }`);
  push(state, `${scopeVar}.addRangeCleanup(() => removeNodes(${nodesVar}));`);
  sink.push({ kind: 'spread', name: nodesVar });
}

/**
 * Emit one module-local component-reference instance (M06b1a-1).
 *
 * The child body is the module-level `<Child>__mount`, so one component body is
 * emitted once per module however often it is referenced. Each reference owns a
 * fresh child scope (M04 ownership: disposal, rollback and range cleanup are the
 * parent's), the parent appends the returned nodes to the enclosing sink in
 * authored order, and props are a per-read getter record over the DEFINING
 * (parent) scope — `{ get text() { return <parent read>; } }` — never cached.
 * The child refreshes a prop-dependent slot through the defining-scope signals
 * in `host.propDeps`: the parent bindings the passed prop expressions depend on,
 * plus the parent's own props channel when a getter passes a parent prop.
 */
export function emitComponentRef(
  state: EmitState,
  node: FunctionModelComponentRef,
  sink: SinkEntry[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): void {
  const span: IrSpan = node.span;
  if (state.listDepth > 0) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_COMPONENT',
      `component '<${node.name}>' inside a list entry template needs the child update hook (M06b1b); a keyed reuse would keep the first mount's props`,
      span,
    );
    return;
  }
  const target = state.componentByName.get(node.name);
  if (target === undefined) {
    // A tag that resolves to a static import of a host-resolved recipe module is
    // a CROSS-MODULE reference (B2); every other unresolved tag keeps the
    // pre-existing refusal (a dynamic alias, a namespace member, an unmarked
    // module).
    emitExternalComponentRef(state, node, sink, records);
    return;
  }
  if (!localComponentAcceptsReference(target, node)) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_COMPONENT',
      `component '<${node.name}>' does not declare a props parameter, but this reference passes props or children`,
      span,
    );
    return;
  }
  const ownedBindings = target.resources.filter(
    (resource) => resource.kind === 'signal' || resource.kind === 'computed',
  );
  if (ownedBindings.length > 0) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_COMPONENT',
      `component '<${node.name}>' owns signal/computed resources; a child instance cannot resolve host bindings without sharing the parent instance (M06b2/M07 own it)`,
      span,
    );
    return;
  }
  // Children recipe (M06b2a). The definition site is the mount scope the ref is
  // emitted in: a ref inside a reusable recipe body would need the children
  // recipe to be created per insertion (its definition owner is the recipe
  // instance scope), so that nesting stays refused with a stated reason.
  if (node.childrenRecipeId !== null && state.recipeDepth > 0) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_CHILDREN',
      `children on '<${node.name}>' inside a reusable JSX value body are outside the M06b2a slice: the children recipe would be created once per component mount, but its definition owner is the recipe instance scope (created per insertion)`,
      span,
    );
    return;
  }
  // A component that projects `props.children` statically needs a recipe: a
  // reference without JSX children would mount with an absent recipe (the
  // runtime check below documents the host/root case). Fail closed at compile
  // time where the absence is known.
  if (
    node.childrenRecipeId === null &&
    !node.forwardsChildren &&
    componentProjectsChildren(target)
  ) {
    diag(
      state,
      'OEIR_LEAF_MISSING_CHILDREN',
      `component '<${node.name}>' projects props.children but this reference passes no JSX children; every projection needs a children recipe`,
      span,
    );
    return;
  }
  const childrenRecipeVar = node.forwardsChildren
    ? state.childrenRecipeVar
    : node.childrenRecipeId === null
      ? null
      : (state.recipeVars.get(node.childrenRecipeId) ?? null);
  if (node.childrenRecipeId !== null && childrenRecipeVar === null) {
    diag(
      state,
      'OEIR_LEAF_MISSING_RECIPE',
      `children recipe '${node.childrenRecipeId}' of '<${node.name}>' has no emitted recipe (it is not reachable from any admitted root)`,
      span,
    );
    return;
  }

  const id = state.counter.value++;
  const props = emitComponentRefProps(state, node, records, state.hostVar, childrenRecipeVar, {
    id,
  });
  if (props === null) return;
  const { propsExpr, hostFields } = props;
  const nodesVar = `${INTERNAL_PREFIX}childNodes${id}`;
  // 16b-LC retained-child: a site the module plan selected retains its child logical instance
  // on the ROOT element instance (depth-1). Every other site keeps today's text
  // exactly: a demoted target, a recipe/claim-time-recipe body, a list entry or
  // any non-root body emits no ledger text.
  const retained = state.retention !== null && state.retention.retainedRefs.has(node);
  const hostVar = `${INTERNAL_PREFIX}childHost${id}`;
  const scopeVar = `${INTERNAL_PREFIX}childScope${id}`;
  const setupHostVar = `${INTERNAL_PREFIX}childSetupHost${id}`;
  const instanceVar = `${INTERNAL_PREFIX}childInstance${id}`;
  const failureVar = `${INTERNAL_PREFIX}childFailure${id}`;

  if (!retained) {
    // The child instance's host record: the parent host bindings (so the child
    // resolves its own host reads from the same module-level record) plus the
    // defining-scope signals behind the passed prop expressions.
    push(state, `const ${hostVar} = { bindings: ${state.hostVar}.bindings, ${hostFields} };`, span);

    // Fresh child scope, exception-safe mount, range cleanup before the parent
    // can append: the same ownership mapping the M04 mount contract uses.
    push(state, `const ${scopeVar} = ${state.scopeVar}.child();`, span);
    push(state, `let ${nodesVar};`);
    push(state, `try {`);
    state.indent += 1;
    props.activate?.(scopeVar);
    push(
      state,
      `${nodesVar} = ${node.name}${MOUNT_SUFFIX}(${scopeVar}, ${propsExpr}, ${hostVar});`,
      span,
    );
    state.indent -= 1;
    push(state, `} catch (error) { ${scopeVar}.dispose(true); throw error; }`);
    push(state, `${scopeVar}.addRangeCleanup(() => removeNodes(${nodesVar}));`);
    sink.push({ kind: 'spread', name: nodesVar });
    return;
  }

  // Retained site (B1): the retained scope owns the setup record ONLY; the
  // per-connect mount scope stays parented on the structural owner exactly as
  // today (`state.scopeVar.child()`), so disconnect and branch removal cascade
  // it. The setup-host literal carries the parent bindings/prop deps the setup
  // factory is allowed to read; it is compiler-private generated text, never a
  // shell host producer.
  const siteKey = siteKeyLiteral(span);
  const setupScopeVar = `${INTERNAL_PREFIX}setupScope${id}`;
  const setupBody = `${node.name}${LEAF_SETUP_SUFFIX}(${setupScopeVar}, ${propsExpr}, ${setupHostVar})`;
  const setupCall = state.retention!.setupBodies.has(node.name)
    ? props.retainedSpread === undefined
      ? `(${setupScopeVar}) => ${setupBody}`
      : `(${setupScopeVar}) => ({ ...${setupBody}, ${props.retainedSpread.entry} })`
    : `() => ({})`;
  push(
    state,
    `const ${setupHostVar} = { bindings: ${state.hostVar}.bindings, ${hostFields}${childHostElementField(state, node)}${childPropertyChangeField(state, node)}${childErrorBoundaryField(state, node)}${childContextField(state, node)} };`,
    span,
  );
  push(
    state,
    `const ${instanceVar} = ${state.helpers.use('retainChildInstance')}(${state.hostVar}.instance, ${siteKey}, ${state.scopeVar}, ${setupCall});`,
    span,
  );
  props.retainedSpread?.adopt(`${instanceVar}.record`);
  push(state, `const ${scopeVar} = ${state.scopeVar}.child();`, span);
  push(
    state,
    `const ${hostVar} = { bindings: ${setupHostVar}.bindings, propDeps: ${setupHostVar}.propDeps, propDepsFor: ${setupHostVar}.propDepsFor, instance: ${instanceVar}.scope, setup: ${instanceVar}.record${childHostElementField(state, node)}${childErrorReportField(state, node)}${childContextField(state, node)}${retainedTransactionField(state, node.name)} };`,
    span,
  );
  push(state, `let ${nodesVar};`);
  push(state, `try {`);
  state.indent += 1;
  props.activate?.(scopeVar);
  push(
    state,
    `${nodesVar} = ${node.name}${MOUNT_SUFFIX}(${scopeVar}, ${propsExpr}, ${hostVar});`,
    span,
  );
  state.indent -= 1;
  // B2 cleanup-first catch: the per-connect scope is disposed FIRST and the
  // ledger entry released SECOND; both are always attempted. The original
  // construction error wins when both cleanups are clean, otherwise the first
  // cleanup failure surfaces.
  push(state, `} catch (error) {`);
  state.indent += 1;
  push(state, `let ${failureVar} = null;`);
  push(state, `try { ${scopeVar}.dispose(true); } catch (failure) { ${failureVar} = failure; }`);
  push(
    state,
    `try { ${state.helpers.use('releaseChildInstance')}(${state.hostVar}.instance, ${siteKey}); } catch (failure) { ${failureVar} ??= failure; }`,
  );
  push(state, `throw ${failureVar} ?? error;`);
  state.indent -= 1;
  push(state, `}`);
  push(state, `${scopeVar}.addRangeCleanup(() => removeNodes(${nodesVar}));`);
  sink.push({ kind: 'spread', name: nodesVar });
}

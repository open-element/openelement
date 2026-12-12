/** Emit module-local and cross-module function-component references. */
import { type SinkEntry } from './mount-sink.ts';

import { type FunctionModelComponentRef } from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { UNKNOWN_COMPONENT_DIAGNOSTIC_CODE } from '../../semantic-core/diagnostics/index.ts';
import {
  type EmitState,
  push,
  INTERNAL_PREFIX,
  diag,
  externalComponentOf,
  registerExternalComponentUse,
  MOUNT_SUFFIX,
} from './emission.ts';
import { emitLocalChildInstance } from './child-instance-lifecycle.ts';
import {
  resolveComponentChildren,
  admitLocalComponentRef,
  emitComponentRefProps,
} from './component-ref-props.ts';
import { componentProjectsChildren } from './structure.ts';
import { listComponentRefAdmitted } from './structure-claimability.ts';

/**
 * One CROSS-MODULE function-component reference.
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
  const span = node.span;
  const external = externalComponentOf(state.emission, node.name);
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
  const childrenRecipeVar = resolveComponentChildren(
    state,
    node,
    'mount',
    external.projectsChildren,
  );
  if (childrenRecipeVar === undefined) return;
  const props = emitComponentRefProps(state, node, records, state.hostVar, childrenRecipeVar);
  if (props === null) return;
  registerExternalComponentUse(state.emission, external);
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
  push(
    state,
    `${scopeVar}.addRangeCleanup(() => ${state.helpers.use('removeNodes')}(${nodesVar}));`,
  );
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
  const span = node.span;
  if (state.listDepth > 0 && !listComponentRefAdmitted(node)) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_COMPONENT',
      `JSX children on '<${node.name}>' inside a list entry need a separate recipe owner for each entry`,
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
  if (!admitLocalComponentRef(state, node, target)) return;
  if (node.childrenRecipeId !== null && state.recipeDepth > 0) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_CHILDREN',
      `children on '<${node.name}>' inside a reusable JSX value body are outside the M06b2a slice: the children recipe would be created once per component mount, but its definition owner is the recipe instance scope (created per insertion)`,
      span,
    );
    return;
  }
  const childrenRecipeVar = resolveComponentChildren(
    state,
    node,
    'mount',
    node.childrenRecipeId === null && !node.forwardsChildren && componentProjectsChildren(target),
  );
  if (childrenRecipeVar === undefined) return;
  const id = state.counter.value++;
  const props = emitComponentRefProps(state, node, records, state.hostVar, childrenRecipeVar, {
    id,
  });
  if (props === null) return;
  const child = emitLocalChildInstance(
    state,
    node,
    props,
    id,
    'mount',
    ({ hostVar, scopeVar, nodesVar }) => {
      props.activate?.(scopeVar);
      push(
        state,
        `${nodesVar} = ${node.name}${MOUNT_SUFFIX}(${scopeVar}, ${props.propsExpr}, ${hostVar});`,
        span,
      );
    },
  );
  sink.push({ kind: 'spread', name: child.nodesVar });
}

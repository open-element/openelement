/**
 * Server-side composition: one component reference in the SSR producer.
 *
 * Split from `server-emission.ts` (Alpha18 L1): the module-local reference
 * (which calls the child's `<Child>__ssr` and passes a children renderer when
 * the child projects `props.children`) and the cross-module B2 reference (which
 * pushes the child recipe module's content-only producer bytes synchronously).
 */

import {
  type FunctionModelComponentRef,
  type FunctionExpressionRef,
} from '../../semantic-core/function-frontend.ts';
import { type IrSpan } from '../types.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { componentProjectsChildren } from './structure.ts';
import { localComponentAcceptsReference } from './structure-claimability.ts';
import {
  type EmitState,
  recordFor,
  declareReads,
  pushParts,
  push,
  diag,
  type SpanLike,
  componentPropAdmitted,
  externalComponentOf,
  registerExternalComponentUse,
  INTERNAL_PREFIX,
  IDENTIFIER_PATTERN,
  SSR_HELPER_PREFIX,
  SSR_SUFFIX,
} from './emission.ts';
import { emitComponentRefProps } from './component-ref-props.ts';
import { UNKNOWN_COMPONENT_DIAGNOSTIC_CODE } from '../../semantic-core/diagnostics/index.ts';
import {
  componentNeedsSsrContextScope,
  GENERATED_CONTEXT_SCOPE_RECORD,
} from './instance-emission.ts';

/**
 * M08 composition SSR — one component reference. The emitted call uses the
 * SAME model component map and the SAME per-read props record the mount builds:
 * a fresh `{ get name() { return <lowered record>; } }` object at this call
 * site, never a cached value. The child body is emitted once per module
 * (`<Child>__ssr`), so two references with different props call one function
 * twice and each call evaluates its own record.
 *
 * A children-projecting target is called through its module-local
 * `__oe_ssrComponent_<Child>` helper with the children recipe's render function as the
 * third argument; that function is the one referenced-recipe helper, so a
 * child projecting twice calls it twice. A reference with JSX children to a
 * child that ignores them passes no renderer, exactly like mount's unused
 * children channel.
 */
/**
 * B2 / ADR-0185 D-4 — one CROSS-MODULE component reference in the SSR producer.
 *
 * The child's content-only `<Name>__ssr(props, host)` bytes are pushed
 * synchronously into the parent's output; the parent owns composition of the
 * returned string. No host tag, DSD template, stylesheet link or shell byte
 * crosses the boundary, and the child's per-render contract (no reactive graph,
 * no cross-request state) is unchanged. The reference is mounted/claimed by the
 * parent's own phase functions, so a child that emitted no `__ssr` is refused by
 * the recipe-module admission before this site is reached.
 */
function emitSsrExternalComponentRef(
  state: EmitState,
  node: FunctionModelComponentRef,
  outVar: string,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): boolean {
  const span: IrSpan = node.span;
  const external = externalComponentOf(state.component, node.name);
  if (external === undefined) {
    diag(
      state,
      UNKNOWN_COMPONENT_DIAGNOSTIC_CODE,
      `cannot resolve component '<${node.name}>': declare a function component in this module or import one admitted by the build`,
      span,
    );
    return false;
  }
  // A18-06 children channel across modules: the parent owns the recipe, so its
  // SSR helper (one generated render function per authored children value) is
  // passed in the child's props record and the child's exported `ssr` wrapper
  // forwards it to every projection. The wrapper is content-only and stays
  // synchronous; no host byte or renderer handle escapes the parent's graph.
  if (node.childrenRecipeId === null && !node.forwardsChildren && external.projectsChildren) {
    diag(
      state,
      'OEIR_LEAF_MISSING_CHILDREN',
      `component '<${node.name}>' projects props.children but this reference passes no JSX children; every projection needs a children recipe`,
      span,
    );
    return false;
  }
  const childrenRenderVar = node.forwardsChildren
    ? state.ssrChildrenRenderVar
    : node.childrenRecipeId === null
      ? null
      : (state.ssrRecipeVars.get(node.childrenRecipeId) ?? null);
  if (node.childrenRecipeId !== null && childrenRenderVar === null) {
    diag(
      state,
      'OEIR_LEAF_MISSING_RECIPE',
      `children recipe '${node.childrenRecipeId}' of '<${node.name}>' has no emitted SSR render function (it is not reachable from any admitted root)`,
      span,
    );
    return false;
  }
  const props = emitComponentRefProps(state, node, records, state.hostVar, childrenRenderVar, {
    server: true,
  });
  if (props === null) return false;
  registerExternalComponentUse(state.component, external);
  push(state, `${outVar}.push(${external.alias}.ssr(${props.propsExpr}, ${state.hostVar}));`, span);
  return true;
}

export function emitSsrComponentRef(
  state: EmitState,
  node: FunctionModelComponentRef,
  outVar: string,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): boolean {
  const span: IrSpan = node.span;
  if (state.listDepth > 0) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_COMPONENT',
      `component '<${node.name}>' inside a list entry template needs the child update hook (M06b1b); a keyed reuse would keep the first mount's props`,
      span,
    );
    return false;
  }
  const target = state.componentByName.get(node.name);
  if (target === undefined) {
    // A host-resolved imported tag is the B2 cross-module reference (the child's
    // exported `<Name>__ssr` producer is called through the frozen entry); any
    // other unresolved tag keeps the authored refusal.
    return emitSsrExternalComponentRef(state, node, outVar, records);
  }
  if (!localComponentAcceptsReference(target, node)) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_COMPONENT',
      `component '<${node.name}>' does not declare a props parameter, but this reference passes props or children`,
      span,
    );
    return false;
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
    return false;
  }
  if (node.childrenRecipeId !== null && state.recipeDepth > 0) {
    diag(
      state,
      'OEIR_LEAF_UNSUPPORTED_CHILDREN',
      `children on '<${node.name}>' inside a reusable JSX value body are outside the M06b2a slice: the children recipe would be created once per component mount, but its definition owner is the recipe instance scope (created per insertion)`,
      span,
    );
    return false;
  }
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
    return false;
  }
  const childrenRenderVar = node.forwardsChildren
    ? state.ssrChildrenRenderVar
    : node.childrenRecipeId === null
      ? null
      : (state.ssrRecipeVars.get(node.childrenRecipeId) ?? null);
  if (node.childrenRecipeId !== null && childrenRenderVar === null) {
    diag(
      state,
      'OEIR_LEAF_MISSING_RECIPE',
      `children recipe '${node.childrenRecipeId}' of '<${node.name}>' has no emitted SSR render function (it is not reachable from any admitted root)`,
      span,
    );
    return false;
  }
  let propsExpr = '{}';
  if (node.spreadProps !== undefined) {
    const props = emitComponentRefProps(state, node, records, state.hostVar, childrenRenderVar, {
      server: true,
    });
    if (props === null) return false;
    propsExpr = props.propsExpr;
  } else {
    const admitted: Array<
      | { readonly kind: 'static'; readonly name: string; readonly value: string }
      | {
          readonly kind: 'dynamic';
          readonly name: string;
          readonly expression: FunctionExpressionRef;
          readonly span: SpanLike;
        }
    > = [];
    let refused = false;
    for (const attribute of node.props) {
      if (attribute.name === 'key') continue;
      if (attribute.name === 'children') {
        diag(
          state,
          'OEIR_LEAF_UNSUPPORTED_COMPONENT',
          `'children' on component '<${node.name}>' must be authored as JSX children, not a prop value: it is the recipe projection channel (JSX value model §4.4)`,
          span,
        );
        refused = true;
        continue;
      }
      if (!componentPropAdmitted(state, attribute, node.name, span)) {
        refused = true;
        continue;
      }
      admitted.push(attribute);
    }
    if (refused) return false;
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
      if (record === null || !declareReads(state, record)) return false;
      resolved.push({ kind: 'dynamic', name: prop.name, record, span: prop.span });
    }
    if (resolved.length > 0) {
      const id = state.counter.value++;
      const propsVar = `${INTERNAL_PREFIX}childProps${id}`;
      push(state, `const ${propsVar} = {`, span);
      state.indent += 1;
      for (const prop of resolved) {
        const key = IDENTIFIER_PATTERN.test(prop.name) ? prop.name : JSON.stringify(prop.name);
        if (prop.kind === 'static') {
          push(state, `${key}: ${JSON.stringify(prop.value)},`);
          continue;
        }
        pushParts(state, [`get ${key}() { return (`, { record: prop.record }, '); },'], prop.span);
      }
      state.indent -= 1;
      push(state, '};');
      propsExpr = propsVar;
    }
  }
  // `16b-CTX` SERVER side: a child producer whose subtree uses context takes the
  // render scope as its trailing argument. The scope is the CALLER's own
  // (`__oe_contextScope`), and the child joins it as `owner()` — which is why a
  // nested provider shadows the outer one for its subtree and a sibling
  // reference cannot see it, on the server exactly as on the client.
  const childScopeArg = componentNeedsSsrContextScope(target, state.componentByName)
    ? `, ${GENERATED_CONTEXT_SCOPE_RECORD}`
    : '';
  if (componentProjectsChildren(target)) {
    if (childrenRenderVar === null) return false;
    push(
      state,
      `${outVar}.push(${SSR_HELPER_PREFIX}${target.name}(${propsExpr}, ${state.hostVar}, ${childrenRenderVar}${childScopeArg}));`,
      span,
    );
  } else {
    // A fully static child keeps the parameterless M08-1a function; extra
    // arguments are harmless and the static body reads no prop by definition.
    push(
      state,
      `${outVar}.push(${node.name}${SSR_SUFFIX}(${propsExpr}, ${state.hostVar}${childScopeArg}));`,
      span,
    );
  }
  return true;
}

import type { FunctionModelComponentRef } from '../../semantic-core/function-frontend.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { UNKNOWN_COMPONENT_DIAGNOSTIC_CODE } from '../../semantic-core/diagnostics/index.ts';
import {
  emitComponentRefProps,
  resolveComponentChildren,
  admitLocalComponentRef,
} from './component-ref-props.ts';
import { type ElementContext, namespaceCode } from './structure-directory.ts';
import { componentProjectsChildren } from './structure-emission-view.ts';
import { type EmitState } from './emission-state.ts';
import { INTERNAL_PREFIX } from './emission-names.ts';
import { push, diag } from './emission-text.ts';
import { externalComponentOf, registerExternalComponentUse } from './emission-context.ts';
import { siteKeyLiteral, LEAF_SETUP_SUFFIX } from './instance-setup-contract.ts';
import {
  childHostElementField,
  childPropertyChangeField,
  childErrorBoundaryField,
  childContextField,
  childErrorReportField,
} from './instance-capabilities.ts';
import { retainedTransactionField } from './instance-replay.ts';

interface ChildSite {
  readonly hostVar: string;
  readonly scopeVar: string;
  readonly nodesVar: string;
}

/**
 * Both phases parent the connection scope on the structural owner. Only the
 * setup record survives reconnect. A failed claim leaves borrowed DOM intact.
 */
export function emitChildInstance(
  state: EmitState,
  node: FunctionModelComponentRef,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  context: ElementContext,
  phase: 'mount' | 'claim',
  emitCall: (site: ChildSite, propsExpr: string, alias?: string) => void,
): (ChildSite & { retained: boolean; activate: ((scope: string) => void) | undefined }) | null {
  const { span, name } = node;
  const local = state.componentByName.get(name);
  const external = local ? undefined : externalComponentOf(state.emission, name);
  if (!local && !external) {
    diag(
      state,
      UNKNOWN_COMPONENT_DIAGNOSTIC_CODE,
      `cannot resolve component '<${name}>': declare a function component in this module or import one admitted by the build`,
      span,
    );
    return null;
  }
  if (phase === 'mount' && local && !admitLocalComponentRef(state, node, local)) return null;
  if (state.recipeDepth > 0) {
    if (node.childrenRecipeId !== null) {
      diag(
        state,
        'OEIR_LEAF_UNSUPPORTED_CHILDREN',
        `children on '<${name}>' inside a reusable JSX value body require a recipe per insertion`,
        span,
      );
      return null;
    }
    if (external) {
      diag(
        state,
        'OEIR_LEAF_UNSUPPORTED_COMPONENT',
        `cross-module component '<${name}>' inside a reusable JSX value body is outside the B2 slice`,
        span,
      );
      return null;
    }
  }
  const projects =
    external?.projectsChildren ??
    (local !== undefined &&
      node.childrenRecipeId === null &&
      !node.forwardsChildren &&
      componentProjectsChildren(local));
  const children = resolveComponentChildren(state, node, phase, projects);
  if (children === undefined) return null;
  const id = state.counter.value++;
  const props = emitComponentRefProps(state, node, records, state.hostVar, children, { id });
  if (props === null) return null;
  if (external) registerExternalComponentUse(state.emission, external);
  const code = namespaceCode(context, state.hostVar);
  const namespace = code ? `, ns: ${code}` : '';
  const registry = state.emission.registryField;
  const { propsExpr, hostFields } = props;
  const hostVar = `${INTERNAL_PREFIX}childHost${id}`;
  const scopeVar = `${INTERNAL_PREFIX}childScope${id}`;
  const nodesVar = `${INTERNAL_PREFIX}childNodes${id}`;
  // A child component claims inside the same retained root as its parent, so
  // its claim host must see the root's owned nodes for suffix tolerance.
  const retainedField = `, retained: ${state.hostVar}.retained`;
  const site = { hostVar, scopeVar, nodesVar };
  const retention = state.retention;
  const siteKey = retention?.retainedRefs.has(node) ? siteKeyLiteral(span) : null;
  if (retention && siteKey !== null) {
    const setupHostVar = `${INTERNAL_PREFIX}childSetupHost${id}`;
    const instanceVar = `${INTERNAL_PREFIX}childInstance${id}`;
    const setupScopeVar = `${INTERNAL_PREFIX}setupScope${id}`;
    const setupBody = `${node.name}${LEAF_SETUP_SUFFIX}(${setupScopeVar}, ${propsExpr}, ${setupHostVar})`;
    const setupCall = retention.setupBodies.has(node.name)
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
      `const ${hostVar} = { bindings: ${setupHostVar}.bindings, propDeps: ${setupHostVar}.propDeps, propDepsFor: ${setupHostVar}.propDepsFor, instance: ${instanceVar}.scope, setup: ${instanceVar}.record${childHostElementField(state, node)}${childErrorReportField(state, node)}${childContextField(state, node)}${retainedTransactionField(state, node.name)}${retainedField}${namespace}${registry} };`,
      span,
    );
  } else {
    push(
      state,
      `const ${hostVar} = { bindings: ${state.hostVar}.bindings, ${hostFields}${childHostElementField(state, node)}${retainedField}${namespace}${registry} };`,
      span,
    );
    push(state, `const ${scopeVar} = ${state.scopeVar}.child();`, span);
  }
  push(state, `let ${nodesVar};`);
  push(state, 'try {');
  state.indent += 1;
  if (phase === 'mount') props.activate?.(scopeVar);
  emitCall(site, propsExpr, external?.alias);
  state.indent -= 1;
  const removeDom = phase === 'mount';
  if (siteKey === null) {
    push(state, `} catch (error) { ${scopeVar}.dispose(${removeDom}); throw error; }`);
  } else {
    // Attempt both cleanups. The first cleanup failure takes precedence.
    const failureVar = `${INTERNAL_PREFIX}childFailure${id}`;
    push(state, `} catch (error) {`);
    state.indent += 1;
    push(state, `let ${failureVar} = null;`);
    push(
      state,
      `try { ${scopeVar}.dispose(${removeDom}); } catch (failure) { ${failureVar} = failure; }`,
    );
    push(
      state,
      `try { ${state.helpers.use('releaseChildInstance')}(${state.hostVar}.instance, ${siteKey}); } catch (failure) { ${failureVar} ??= failure; }`,
    );
    push(state, `throw ${failureVar} ?? error;`);
    state.indent -= 1;
    push(state, `}`);
  }
  push(
    state,
    `${scopeVar}.addRangeCleanup(() => ${state.helpers.use('removeNodes')}(${nodesVar}));`,
  );
  return { ...site, retained: siteKey !== null, activate: props.activate };
}

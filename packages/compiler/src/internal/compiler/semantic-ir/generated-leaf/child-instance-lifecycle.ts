import type { FunctionModelComponentRef } from '../../semantic-core/function-frontend.ts';
import type { EmittedComponentRefProps } from './component-ref-props.ts';
import { type EmitState, INTERNAL_PREFIX, push } from './emission.ts';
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

interface ChildSite {
  readonly hostVar: string;
  readonly scopeVar: string;
  readonly nodesVar: string;
}

/**
 * Both phases parent the connection scope on the structural owner. Only the
 * setup record survives reconnect. A failed claim leaves borrowed DOM intact.
 */
export function emitLocalChildInstance(
  state: EmitState,
  node: FunctionModelComponentRef,
  props: EmittedComponentRefProps,
  id: number,
  phase: 'mount' | 'claim',
  emitCall: (site: ChildSite) => void,
): ChildSite & { retained: boolean } {
  const span = node.span;
  const { propsExpr, hostFields } = props;
  const hostVar = `${INTERNAL_PREFIX}childHost${id}`;
  const scopeVar = `${INTERNAL_PREFIX}childScope${id}`;
  const nodesVar = `${INTERNAL_PREFIX}childNodes${id}`;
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
      `const ${hostVar} = { bindings: ${setupHostVar}.bindings, propDeps: ${setupHostVar}.propDeps, propDepsFor: ${setupHostVar}.propDepsFor, instance: ${instanceVar}.scope, setup: ${instanceVar}.record${childHostElementField(state, node)}${childErrorReportField(state, node)}${childContextField(state, node)}${retainedTransactionField(state, node.name)} };`,
      span,
    );
  } else {
    push(state, `const ${hostVar} = { bindings: ${state.hostVar}.bindings, ${hostFields} };`, span);
    push(state, `const ${scopeVar} = ${state.scopeVar}.child();`, span);
  }
  push(state, `let ${nodesVar};`);
  push(state, 'try {');
  state.indent += 1;
  emitCall(site);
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
  return { ...site, retained: siteKey !== null };
}

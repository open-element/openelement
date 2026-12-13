/** Track one JSX slot through the existing Element signal engine and lifetime. */
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { moduleUsesErrorBoundary } from './emission-features.ts';
import { ERROR_REPORT_PROPERTY } from './emission-names.ts';
import { dependencyNames, type Dependency } from './emission-dependencies.ts';
import type { EmitState } from './emission-state.ts';
import { nextName, push, pushParts, type SpanLike } from './emission-text.ts';

export interface RuntimeSignalTracking {
  readonly props?: readonly string[] | null;
}

export function runtimeSignalTracking(
  state: EmitState,
  record: LoweredExpressionRecord,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  dependencies: readonly Dependency[],
): RuntimeSignalTracking | null {
  if (record.runtimeSignalReads === undefined) return null;
  const visited = new Set<string>([record.id]);
  const called: LoweredExpressionRecord[] = [];
  let opaque = false;
  const visit = (expression: LoweredExpressionRecord): void => {
    const reads = expression.runtimeSignalReads;
    if (reads === undefined) return;
    opaque ||= reads.opaqueMember;
    for (const { name, start } of reads.calls) {
      const resource = state.component.resources.find(
        (entry) => entry.kind === 'local' && entry.name === name && entry.span.start === start,
      );
      const initializer = resource?.expression;
      if (initializer == null || visited.has(initializer.id)) continue;
      visited.add(initializer.id);
      const callable = records.get(initializer.id);
      if (callable === undefined) continue;
      called.push(callable);
      visit(callable);
    }
  };
  visit(record);
  if (!opaque) return null;

  const observed = [...dependencies];
  for (const callable of called) {
    const props = dependencyNames(state, callable, true);
    if (props !== null) observed.push(...props);
  }
  const propDependencies = observed.filter((dependency) => dependency.fromProps);
  if (propDependencies.length === 0) return {};
  if (propDependencies.some(({ propKeys }) => propKeys == null)) return { props: null };
  return { props: [...new Set(propDependencies.flatMap(({ propKeys }) => propKeys ?? []))] };
}

/**
 * Cache each result, including failures, inside one computed. A failed refresh
 * reaches the normal error boundary without mutating the DOM or interrupting
 * the source subscription, and the next write can evaluate the slot again.
 */
export function emitRuntimeSignalSlot(
  state: EmitState,
  record: LoweredExpressionRecord,
  tracking: RuntimeSignalTracking,
  anchor: SpanLike,
  write: (value: string) => void,
  refreshEntry?: (refresh: string) => void,
  accessor = '',
): void {
  const slot = nextName(state, 'trackedSlot');
  const apply = nextName(state, 'writeTrackedSlot');
  const result = nextName(state, 'trackedResult');
  const entryRevision = refreshEntry === undefined ? null : nextName(state, 'entryRevision');
  const propKeys = tracking.props;
  if (entryRevision !== null) {
    push(state, `const ${entryRevision} = ${state.helpers.use('signal')}(0);`, anchor);
  }
  if (propKeys !== undefined) state.usesPropSelector = true;

  push(state, `const ${slot} = ${state.helpers.use('computed')}(() => {`, anchor);
  state.indent += 1;
  push(state, 'try {');
  state.indent += 1;
  if (entryRevision !== null) push(state, `${entryRevision}.value;`);
  if (propKeys !== undefined) {
    const select =
      propKeys === null
        ? `${state.hostVar}.propDeps`
        : `${state.hostVar}.propDepsFor?.select(${JSON.stringify(propKeys)}) ?? ${state.hostVar}.propDeps`;
    push(state, `for (const source of ${select}) source.value;`, anchor);
  }
  pushParts(state, ['return { ok: true, value: (', { record }, `${accessor}) };`], anchor);
  state.indent -= 1;
  push(state, '} catch (error) { return { ok: false, error }; }');
  state.indent -= 1;
  push(state, '});');
  push(state, `function ${apply}(${result}) {`, anchor);
  state.indent += 1;
  push(state, `if (!${result}.ok) throw ${result}.error;`);
  write(`${result}.value`);
  state.indent -= 1;
  push(state, '}');

  const activate = () => {
    push(state, `${apply}(${slot}.value);`, anchor);
    let subscriber = apply;
    if (moduleUsesErrorBoundary(state)) {
      subscriber = nextName(state, 'notifyTrackedSlot');
      push(
        state,
        `const ${subscriber} = ${state.helpers.use('guardUpdate')}(${apply}, ${state.hostVar}.${ERROR_REPORT_PROPERTY});`,
      );
    }
    const untracked = state.helpers.use('runUntracked');
    push(
      state,
      `${state.helpers.use('bindSignalWrites')}(${state.scopeVar}, ${slot}, "JSX slot", (next) => ${untracked}(() => ${subscriber}(next)));`,
      anchor,
    );
  };
  if (entryRevision !== null && refreshEntry !== undefined) {
    const refresh = nextName(state, 'refresh');
    const untracked = state.helpers.use('runUntracked');
    push(
      state,
      `function ${refresh}() { ${untracked}(() => { ${entryRevision}.value += 1; }); }`,
      anchor,
    );
    refreshEntry(refresh);
  }
  if (state.claimEntry === null) activate();
  else state.claimEntry.activate.push(activate);
}

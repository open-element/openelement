/** Emit module-local and cross-module function-component references. */
import { type SinkEntry } from './mount-sink.ts';

import { type FunctionModelComponentRef } from '../../semantic-core/function-frontend.ts';
import { type LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { type EmitState, push, diag, MOUNT_SUFFIX } from './emission.ts';
import { emitChildInstance } from './child-instance-lifecycle.ts';
import type { ElementContext } from './structure.ts';
import { listComponentRefAdmitted } from './structure-claimability.ts';

export function emitComponentRef(
  state: EmitState,
  node: FunctionModelComponentRef,
  sink: SinkEntry[],
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  context: ElementContext,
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
  const child = emitChildInstance(
    state,
    node,
    records,
    context,
    'mount',
    ({ hostVar, scopeVar, nodesVar }, props, alias) => {
      const mount = alias === undefined ? `${node.name}${MOUNT_SUFFIX}` : `${alias}.mount`;
      push(state, `${nodesVar} = ${mount}(${scopeVar}, ${props}, ${hostVar});`, span);
    },
  );
  if (child) sink.push({ kind: 'spread', name: child.nodesVar });
}

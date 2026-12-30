import type { FunctionModelList } from '../../semantic-core/function-frontend.ts';
import { isAbsoluteModulePath, toPosixModulePath } from '../../vite-module-path.ts';
import { type EmitState } from './emission-state.ts';
import { nextName, push } from './emission-text.ts';

/** Invoke the native mapper once so sparse indexes and indexed accesses follow JavaScript. */
export function openListInput(
  state: EmitState,
  node: FunctionModelList,
  items: string,
  item: string,
  index: string,
): void {
  const method = nextName(state, 'eachMap');
  if (node.optionalReceiver) {
    push(state, `if (${items} != null) {`);
    state.indent += 1;
  }
  push(state, `const ${method} = ${items}.map;`, node.span);
  const { file, line, column } = node.span;
  // Vite supplies a project-relative module ID. A standalone absolute ID has
  // no project anchor, so emit its basename with the authored line and column.
  const path = toPosixModulePath(file);
  const source = isAbsoluteModulePath(path) ? path.slice(path.lastIndexOf('/') + 1) : path;
  const detail = state.emission.omitClaimOrigins
    ? 'JSX lists require the native Array.map method'
    : `${source}:${line}:${column}: JSX lists require the native Array.map method`;
  push(
    state,
    `if (${method} !== [].map) throw new ${state.helpers.global('TypeError')}(${JSON.stringify(detail)});`,
    node.span,
  );
  push(state, `${method}.call(${items}, (${item}, ${index}) => {`, node.span);
  state.indent += 1;
}

export function closeListInput(state: EmitState, node: FunctionModelList): void {
  state.indent -= 1;
  push(state, '});');
  if (node.optionalReceiver) {
    state.indent -= 1;
    push(state, '}');
  }
}

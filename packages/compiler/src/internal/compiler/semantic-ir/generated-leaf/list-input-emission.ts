import { type EmitState, push } from './emission.ts';

/** Open an Array.map traversal: snapshot the length and check presence before reading each item. */
export function openListInputLoop(state: EmitState, items: string, index: string): void {
  const length = `${index}Limit`;
  push(
    state,
    `for (let ${index} = 0, ${length} = ${items}.length; ${index} < ${length}; ${index}++) {`,
  );
  state.indent += 1;
  push(state, `if (!(${index} in ${items})) continue;`);
}

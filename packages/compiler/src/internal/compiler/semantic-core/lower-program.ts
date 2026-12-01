/**
 * Lower server component JSX to the tree and Parts consumed by its emitter.
 *
 * The lowering is one mechanism split by pass (Alpha18 bigpass-l2): the state
 * machine and shared tree/part primitives live in `lower-program-core.ts`, the
 * await, element, component, expression and list passes in their sibling
 * `lower-program-*` modules, and the shared leaves in
 * `lower-program-support.ts`. This entry keeps the lowering's exported surface
 * identical: `Lowering` and the `ServerComponentBindings` fact.
 */
export type { ServerComponentBindings } from './lower-program-support.ts';
export { Lowering } from './lower-program-core.ts';

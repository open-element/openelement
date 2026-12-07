/**
 * The function frontend JSX node walk: elements, component references, attributes, slots, conditions and lists.
 *
 * Split out of `function-frontend.ts` (Alpha18 bigpass-l2); every body below is
 * the original builder's method text moved verbatim. The methods live in a
 * receiver-typed method table that `function-frontend-builder.ts` installs on
 * the ONE builder prototype: the frontend is a single state machine whose
 * passes call each other in both directions (an expression lowers a JSX recipe
 * through the node walk, the node walk lowers slots back through the expression
 * pass), so a table keeps the bodies byte-identical while every module stays a
 * DAG leaf that imports only the type of the shared receiver.
 *
 * Alpha19 file-size lane: the method bodies now live in the four sibling
 * families this module merges — `function-frontend-node-tree.ts` (branch/node/
 * children/element/attributes), `function-frontend-component-refs.ts` (the
 * component reference and its children recipe), `function-frontend-slots.ts`
 * (one `{...}` child slot) and `function-frontend-lists.ts` (a `map` list and
 * its entry template). `nodeMethods` stays the ONE table `function-frontend-
 * builder.ts` installs, so its merged shape and `NodeMethods` are unchanged.
 */

import { nodeTreeMethods } from './function-frontend-node-tree.ts';
import { componentRefMethods } from './function-frontend-component-refs.ts';
import { slotMethods } from './function-frontend-slots.ts';
import { listMethods } from './function-frontend-lists.ts';

export type NodeMethods = typeof nodeTreeMethods &
  typeof componentRefMethods &
  typeof slotMethods &
  typeof listMethods;

export const nodeMethods: NodeMethods = {
  ...nodeTreeMethods,
  ...componentRefMethods,
  ...slotMethods,
  ...listMethods,
};

/**
 * Structural analysis for the mount, claim and server emitters.
 *
 * The analysis is split by the question it answers (Alpha18 wave 5), and this
 * entry re-exports the same surface the emitters have always imported:
 *
 * - `structure-emission-view.ts` — the chunk views every phase shares: the
 *   reachable reusable-JSX recipes, children projections, text-run
 *   normalization, dynamic-text ordinals and the light-root slot anchors;
 * - `structure-directory.ts` — the static-sibling directory slice and the
 *   declared literal the claim compares it against;
 * - `structure-text.ts` — the parser-context text boundary and its refusal;
 * - `structure-claimability.ts` — the claimability walk, the composition
 *   boundary and the module-level shared-cursor decision;
 * - `structure-class-candidates.ts` — the module's static class tokens.
 *
 * The split is a verbatim move: no analysis changed, and the byte-identity
 * corpus gate covers the emitters that consume it.
 */

export {
  componentProjectsChildren,
  emissionNodes,
  lightSlotAnchorsEnabled,
  normalizeTextRuns,
  referencedRecipeIds,
  slotNameOf,
  ssrSlotAnchorOrdinals,
  type SlotAnchors,
  textOrdinal,
  textSlotOrdinals,
} from './structure-emission-view.ts';
export {
  declaredStaticLiteral,
  directoryParentAllowed,
  type ElementContext,
  elementContext,
  svgLocalName,
  namespaceCode,
  childContext,
  isDirectoryRootComponent,
  staticElementDirectory,
} from './structure-directory.ts';
export { assertTextBoundaryContext } from './structure-text.ts';
export {
  type ClaimChunk,
  type ClaimContext,
  componentClaimable,
  declaredRecipeIdSet,
  moduleUsesSharedClaimCursor,
  nodeClaimable,
  recipeMap,
  treeHasComposition,
} from './structure-claimability.ts';
export { collectStaticClassCandidates } from './structure-class-candidates.ts';

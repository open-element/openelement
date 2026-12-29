import type { ClientIslandAsset } from '@openelement/protocol/client-assets';
import { PAGE_ROOT_ATTRIBUTE } from '@openelement/protocol/part-program';

export { PAGE_ROOT_ATTRIBUTE };
export const ISLAND_ACTIVATION_PREFIX = 'virtual:open-island-activation:';

/** Use all build-admitted activations if an executing host has an opaque closure. */
export function resolveDocumentIslandCatalogue(
  islands: Readonly<Record<string, ClientIslandAsset>>,
  observed: ReadonlySet<string>,
  opaque: boolean,
): string[] {
  const selected = new Set(observed);
  for (const tag of selected) {
    if (opaque) break;
    const activation = islands[tag]?.activation;
    if (!activation) continue;
    if (!activation.children) {
      opaque = true;
      break;
    }
    for (const child of activation.children) selected.add(child);
  }

  // Only the external entry knows the full list in the browser. Never emit
  // the wildcard for a site entry or a document with no eligible activations.
  const tags: string[] = [];
  for (const tag in islands) {
    if (!Object.hasOwn(islands, tag)) continue;
    const asset = islands[tag]!;
    if (!asset.activation || asset.strategy === 'none') continue;
    if (opaque) return ['*'];
    if (selected.has(tag)) tags.push(tag);
  }
  return tags;
}

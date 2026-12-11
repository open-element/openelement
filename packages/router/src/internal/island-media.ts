/** Shared strategy and media validation for authored and generated islands. */
import { HYDRATION_STRATEGIES } from '@openelement/protocol/framework';
import type { IslandDeliveryStrategy } from '@openelement/protocol/ssg';
import { hasControlCharacter } from './control-characters.ts';

export const ISLAND_DELIVERY_STRATEGIES: readonly [...typeof HYDRATION_STRATEGIES, 'media'] = [
  ...HYDRATION_STRATEGIES,
  'media',
];

export function isIslandDeliveryStrategy(value: unknown): value is IslandDeliveryStrategy {
  return (
    typeof value === 'string' && (ISLAND_DELIVERY_STRATEGIES as readonly string[]).includes(value)
  );
}

/**
 * Maximum accepted length of an island media query, measured after
 * trimming. Media queries are data in generated artifacts (quoted as
 * JavaScript literals and handed to `matchMedia`), never executable
 * source; the bound keeps an accidental or hostile value from inflating
 * every artifact that embeds it.
 */
export const ISLAND_MEDIA_QUERY_MAX_LENGTH = 512;

/**
 * Whether {@linkcode media} exceeds the island media-query bound or
 * carries a control character. The length is checked first so an oversized
 * value never pays for the character scan.
 */
export function isInvalidIslandMedia(media: string): boolean {
  return media.length > ISLAND_MEDIA_QUERY_MAX_LENGTH || hasControlCharacter(media);
}

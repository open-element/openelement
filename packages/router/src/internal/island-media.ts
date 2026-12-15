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

export function normalizeIslandMedia(
  media: unknown,
  error: (reason: 'empty' | 'unsafe') => Error,
): string {
  const value = typeof media === 'string' ? media.trim() : '';
  if (!value) throw error('empty');
  if (value.length > ISLAND_MEDIA_QUERY_MAX_LENGTH || hasControlCharacter(value))
    throw error('unsafe');
  return value;
}

export function islandMediaMismatch(
  strategy?: IslandDeliveryStrategy,
  media?: string,
): 'missing' | 'unexpected' | undefined {
  if (strategy === 'media') return media === undefined ? 'missing' : undefined;
  return media === undefined ? undefined : 'unexpected';
}

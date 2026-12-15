import { isValidTagName } from '@openelement/element/authoring';
import type { IslandConfig } from '../authoring-island.ts';
import { hasControlCharacter } from './control-characters.ts';

const fields = {
  ssr: true,
  dsd: true,
  hydrate: true,
  media: true,
  styles: true,
  root: true,
  scopedElements: true,
  delegatesFocus: true,
  formAssociated: true,
  properties: true,
  tags: true,
  tagNames: true,
  exportNames: true,
  tag: true,
} satisfies Record<keyof IslandConfig, true>;

export function isIslandConfigField(key: string): key is keyof IslandConfig {
  return Object.hasOwn(fields, key);
}

export function checkIslandTags(
  value: unknown,
  error: (reason: 'empty' | 'invalid' | 'duplicate', tag?: unknown) => Error,
): string[] {
  if (!Array.isArray(value) || value.length === 0) throw error('empty');
  const seen = new Set<string>();
  return value.map((tag) => {
    if (typeof tag !== 'string' || !isValidTagName(tag)) throw error('invalid', tag);
    if (seen.has(tag)) throw error('duplicate', tag);
    seen.add(tag);
    return tag;
  });
}

export function islandTagsConflict(tags?: readonly string[], aliases?: readonly string[]): boolean {
  return (
    tags !== undefined &&
    aliases !== undefined &&
    (tags.length !== aliases.length || tags.some((tag, index) => tag !== aliases[index]))
  );
}

/** A declaration without explicit tags defers membership to delivery. */
export function checkIslandExports(
  names: Readonly<Record<string, string>>,
  tags: readonly string[] | undefined,
  error: (tag: string) => Error,
  result?: Record<string, string>,
): void {
  const allowed = tags === undefined ? undefined : new Set(tags);
  for (const [tag, name] of Object.entries(names)) {
    if (
      !isValidTagName(tag) ||
      (allowed && !allowed.has(tag)) ||
      typeof name !== 'string' ||
      name.trim() === '' ||
      hasControlCharacter(name)
    ) {
      throw error(tag);
    }
    if (result) result[tag] = name;
  }
}

import { isForbiddenPropKey } from './security.ts';

/** Supported island hydration strategies. */
export const HYDRATE_STRATEGIES: readonly [
  'load',
  'idle',
  'visible',
  'interaction',
  'media',
  'only',
  'none',
] = ['load', 'idle', 'visible', 'interaction', 'media', 'only', 'none'] as const;

/** One supported island hydration strategy. */
export type HydrateStrategy = (typeof HYDRATE_STRATEGIES)[number];

/** Rendering root mode for an island host. */
export type RootMode = 'light' | 'shadow' | 'closed';

/** Attribute carrying serialized props on an island host. */
export const PROP_SEED_ATTR: string = 'data-oe-props';
/** Attribute marking a server-rendered Light DOM host. */
export const SSR_LIGHT_ATTR: string = 'data-oe-ssr';
/** Attribute naming the hydration activation strategy. */
export const ACTIVATE_ATTR: string = 'data-oe-activate';
/** Attribute carrying a media query for the `media` hydration strategy. */
export const MEDIA_ATTR: string = 'data-oe-media';

const RESERVED_CUSTOM_ELEMENT_NAMES: ReadonlySet<string> = /*#__PURE__*/ new Set([
  'annotation-xml',
  'color-profile',
  'font-face',
  'font-face-src',
  'font-face-uri',
  'font-face-format',
  'font-face-name',
  'missing-glyph',
]);

function isPcenChar(cp: number): boolean {
  if (cp >= 97 && cp <= 122) return true;
  if (cp >= 48 && cp <= 57) return true;
  if (cp === 45 || cp === 46 || cp === 95 || cp === 0xb7) return true;
  if (cp >= 0xc0 && cp <= 0xd6) return true;
  if (cp >= 0xd8 && cp <= 0xf6) return true;
  if (cp >= 0xf8 && cp <= 0x37d) return true;
  if (cp >= 0x37f && cp <= 0x1fff) return true;
  if (cp === 0x200c || cp === 0x200d) return true;
  if (cp >= 0x203f && cp <= 0x2040) return true;
  if (cp >= 0x2070 && cp <= 0x218f) return true;
  if (cp >= 0x2c00 && cp <= 0x2fef) return true;
  if (cp >= 0x3001 && cp <= 0xd7ff) return true;
  if (cp >= 0xf900 && cp <= 0xfdcf) return true;
  if (cp >= 0xfdf0 && cp <= 0xfffd) return true;
  return cp >= 0x10000 && cp <= 0xeffff;
}

/** Validate a tag name against the HTML custom-element name grammar. */
export function isValidCustomElementTag(tag: string): boolean {
  if (typeof tag !== 'string' || tag.length === 0) return false;
  if (RESERVED_CUSTOM_ELEMENT_NAMES.has(tag)) return false;
  const first = tag.charCodeAt(0);
  if (first < 97 || first > 122) return false;
  let hasDash = false;
  for (let i = 0; i < tag.length;) {
    const cp = tag.codePointAt(i)!;
    if (cp === 45) hasDash = true;
    else if (!isPcenChar(cp)) return false;
    i += cp > 0xffff ? 2 : 1;
  }
  return hasDash;
}

/** Convert camelCase to kebab-case in one linear pass. */
export function camelToKebab(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      if (i > 0 && value.charCodeAt(i - 1) !== 45) out += '-';
      out += String.fromCharCode(code + 32);
    } else {
      out += value[i]!;
    }
  }
  return out;
}

/** Convert kebab-case to camelCase in one linear pass. */
export function kebabToCamel(value: string): string {
  return value.replace(/-([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
}

/** Parse a prop seed attribute, stripping prototype-pollution keys and bounding depth. */
export function safeParsePropSeed(raw: string, maxDepth: number = 8): Record<string, unknown> {
  const clean = (value: unknown, depth: number): unknown => {
    if (!value || typeof value !== 'object') return value;
    if (depth >= maxDepth) return null;
    if (Array.isArray(value)) return value.map((item) => clean(item, depth + 1));
    const out: Record<string, unknown> = {};
    for (const key in value as Record<string, unknown>) {
      if (!isForbiddenPropKey(key))
        out[key] = clean((value as Record<string, unknown>)[key], depth + 1);
    }
    return out;
  };
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (clean(parsed, 0) as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

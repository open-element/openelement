/**
 * island.ts - Island contracts.
 */

import type { HydrationStrategy } from './framework.ts';
import { camelToKebab } from './forbidden-sinks.ts';

/** Per-island delivery options (hydration strategy and build metadata). */
export interface IslandOptions {
  /** Hydration strategy:
   *   - 'load': load immediately when module is imported
   *   - 'idle': defer to requestIdleCallback (default)
   *   - 'visible': use IntersectionObserver to defer until element is visible
   *   - 'only': render in the browser only
   *   - 'none': omit the client chunk
   *
   * Named `hydrate` to match `IslandConfig` in the Router package — one
   * option name across both packages.
   */
  hydrate?: HydrationStrategy;

  /**
   * Compatibility metadata read by the build-side island scan from the
   * `openElement` sidecar. The component root determines whether server
   * rendering emits Declarative Shadow DOM.
   */
  dsd?: boolean;

  /**
   * Whether this island may be admitted into server rendering.
   *
   * Like `dsd`, decided by the build-side island scan; inert when passed to
   * `defineIsland()`.
   */
  ssr?: boolean;
}

// --- Island sidecar property table (authored contract) --------------

/**
 * The property-table keys an island sidecar entry may carry. The property NAME
 * and TYPE come from the component's typed props parameter; these are the
 * platform facts a type cannot express.
 *
 * ONE vocabulary: the build-time island scan, the compiler lane and the runtime
 * authoring face all read this list, so an accepted key cannot drift between
 * them (a key one reader accepts and another refuses is the same authored
 * source admitted by one half and rejected by the other).
 */
export const ISLAND_PROPERTY_FIELDS: ReadonlySet<string> = new Set([
  'reflect',
  'attribute',
  'default',
]);

/** One admitted sidecar property-table key. */
export type IslandPropertyField = 'reflect' | 'attribute' | 'default';

/**
 * The identifier spelling an island property name must use: it names a typed
 * props member on the generated host. ONE rule for the build scan, the
 * compiler lane and the runtime authoring face.
 */
export const ISLAND_PROPERTY_NAME: RegExp = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * The ONE admitted depth of a recursively literal property default graph. The
 * graph is known at compile time; the bound keeps the generated factory small
 * and stops a pathological nested default from becoming a build hazard. The
 * static readers and the runtime value guard measure depth with this bound.
 */
export const ISLAND_PROPERTY_DEFAULT_MAX_DEPTH = 8;

/**
 * Resolve one declared attribute channel the way every reader does: an omitted
 * `attribute` derives `camelToKebab(name)` (the class-lane casing rule), `false`
 * means the property has no attribute channel, and a string is lowercased.
 * Callers screen the resolved name with the canonical `isSafeAttributeName`
 * predicate before publishing it; the resolution itself is ONE rule.
 */
export function resolveIslandPropertyAttribute(
  name: string,
  declared: false | string | null | undefined,
): string | null {
  if (declared === false || declared === null) return null;
  if (declared === undefined) return camelToKebab(name);
  return declared.toLowerCase();
}

// --- Island transform types ---------------------------------------

/** Options for the build-time island source transform. */
export interface IslandTransformOptions {
  /** Directory containing island/component files (e.g. "app/components") */
  islandsDir: string;
  /** Absolute or relative file path of the source being processed */
  filePath: string;
  /**
   * Layout-convention admission (alpha15 R batch 3): the resolved layout
   * module the router convention owns (`app/layout.tsx`, tag `app-layout`,
   * or a project-relative custom `layout: { import }` override). The gate
   * admits this one path with its resolved tag even though it lives outside
   * `islandsDir`. Absent when the project configures no layout module
   * (`layout: false`, or the deletable convention file is gone).
   */
  layout?: {
    /** Project-relative layout module path (e.g. "app/layout.tsx") */
    path: string;
    /** Resolved layout tag (e.g. "app-layout") */
    tagName: string;
  };
}

/** The island transform output: rewritten source plus extracted facts. */
export interface IslandTransformResult {
  /** Transformed source code with markers */
  code: string;
  /** Detected island entries */
  islands: Array<{ tagName: string; filePath: string }>;
  /** Optional source map */
  map?: string;
}

/** Reserved custom element names per the HTML specification. */
const RESERVED_CUSTOM_ELEMENT_NAMES = new Set([
  'annotation-xml',
  'color-profile',
  'font-face',
  'font-face-src',
  'font-face-uri',
  'font-face-format',
  'font-face-name',
  'missing-glyph',
]);

/** Potential Custom Element Name regular expression (simplified ASCII subset). */
const CUSTOM_ELEMENT_NAME_RE = /^[a-z][a-z0-9._]*(-[a-z0-9._]+)+$/;

/** Check if a tag name is a valid custom element name per HTML spec. */
export function isValidTagName(tagName: string): boolean {
  if (!tagName || typeof tagName !== 'string') return false;
  if (tagName.startsWith('xml')) return false;
  if (RESERVED_CUSTOM_ELEMENT_NAMES.has(tagName)) return false;
  return CUSTOM_ELEMENT_NAME_RE.test(tagName);
}

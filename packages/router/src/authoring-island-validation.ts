// Module split (ADR-0189): this module owns the island declaration's RUNTIME SHAPE ADMISSION — the per-field validators for media, tags, styles and the typed-property table. The same accepted shapes the static scan reads are checked here in one place; the boundary is unchanged: no Vite/build import and no registration.
/**
 * @openelement/router - island declaration runtime shape admission
 *
 * Extracted from `authoring.ts` (1298 lines) by the Alpha18 size pass: the
 * authoring contract is unchanged, only its module boundary moved.
 */
import { isValidTagName } from '@openelement/element/authoring';
import {
  camelToKebab,
  forbiddenSinkReason,
  isSafeAttributeName,
} from '@openelement/protocol/forbidden-sinks';
import { isInvalidIslandMedia, ISLAND_MEDIA_QUERY_MAX_LENGTH } from './internal/island-media.ts';
import { checkIslandStyleList } from './internal/island-style-specifiers.ts';
import { authoringError, IslandErrorCode } from './internal/error-codes.ts';
import { ERROR_PREFIX } from '@openelement/element/authoring';
import type { IslandPropertyConfig } from './authoring-island.ts';

export function validateIslandMedia(media: unknown): string {
  if (typeof media !== 'string' || media.trim() === '') {
    throw authoringError(
      IslandErrorCode.HYDRATE,
      `${ERROR_PREFIX} defineIslandConfig() media must be a non-empty string. ` +
        "Write media: '(min-width: 48rem)' — a CSS media query that gates hydration.",
    );
  }
  const value = media.trim();
  if (isInvalidIslandMedia(value)) {
    throw authoringError(
      IslandErrorCode.HYDRATE,
      `${ERROR_PREFIX} defineIslandConfig() media contains an unsafe or oversized query. ` +
        `Keep the query under ${ISLAND_MEDIA_QUERY_MAX_LENGTH} characters and free of control characters.`,
    );
  }
  return value;
}

export function validateIslandTags(value: unknown, field: 'tags' | 'tagNames'): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw authoringError(
      IslandErrorCode.TAGS,
      `${ERROR_PREFIX} defineIslandConfig() ${field} must be a non-empty array. ` +
        `Write ${field}: ['my-island'] — one or more custom-element tag names, in the same ` +
        'order as the other tag field.',
    );
  }
  const seen = new Set<string>();
  return value.map((tag) => {
    if (typeof tag !== 'string' || !isValidTagName(tag) || seen.has(tag)) {
      throw authoringError(
        IslandErrorCode.TAGS,
        `${ERROR_PREFIX} defineIslandConfig() ${field} contains an invalid or duplicate tag. ` +
          `Every entry in ${field} must be a lowercase custom-element name with a hyphen ` +
          "(e.g. 'my-island'), and no tag may appear twice.",
      );
    }
    seen.add(tag);
    return tag;
  });
}

/**
 * Runtime shape admission for the generated-island `styles` list (GH issue
 * #1800). One accepted shape with the static island scan: a non-empty, bounded,
 * duplicate-free array of relative `.css` specifiers (see
 * `internal/island-style-specifiers.ts` for the one rule).
 */
export function validateIslandStyles(value: unknown): string[] {
  const check = checkIslandStyleList(value);
  if (!check.ok) {
    throw authoringError(
      IslandErrorCode.DESCRIPTOR_SHAPE,
      `${ERROR_PREFIX} defineIslandConfig() styles ${check.reason}. ` +
        "Write styles: ['./island.css'] — one or more relative .css files, resolved against " +
        'the island module by the build and emitted through the existing style plan.',
    );
  }
  return [...check.styles];
}

const ISLAND_PROPERTY_FIELDS = new Set(['reflect', 'attribute', 'default']);
const IDENTIFIER_NAME = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const PROPERTY_DEFAULT_MAX_DEPTH = 8;

/**
 * Runtime shape admission for one declared property default. Primitives and
 * recursively literal arrays/plain objects are admitted (a branded
 * `trustedHtml()` value is a frozen plain object and is admitted here); a
 * function/symbol/class instance/cyclic graph is refused. The BUILD scan and
 * compiler lane own the stricter static-literal and trustedHtml-provenance
 * checks; this is the evaluated-value shape guard.
 */
function isAdmittedIslandDefault(value: unknown, depth: number, seen: Set<object>): boolean {
  if (depth > PROPERTY_DEFAULT_MAX_DEPTH) return false;
  if (typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || value === null) return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.every((entry) => isAdmittedIslandDefault(entry, depth + 1, seen));
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (forbiddenSinkReason('prop', key) !== null) return false;
    if (!isAdmittedIslandDefault((value as Record<string, unknown>)[key], depth + 1, seen)) {
      return false;
    }
  }
  return true;
}

/**
 * Validate one island property table. This is the runtime authoring face of
 * the same accepted shape the static island scan reads: an object map keyed by
 * the typed props member name, each entry carrying only `reflect`, `attribute`
 * and `default`. The type/default agreement is a compiler-lane check (the
 * runtime has no props type to compare against).
 */
export function validateIslandProperties(properties: unknown): void {
  if (typeof properties !== 'object' || properties === null || Array.isArray(properties)) {
    throw authoringError(
      IslandErrorCode.DESCRIPTOR_SHAPE,
      `${ERROR_PREFIX} defineIslandConfig() properties must be an object map keyed by the ` +
        "component's typed property names. " +
        'Write properties: { label: { reflect: true }, count: { default: 0 } }.',
    );
  }
  const names = new Set<string>();
  const attributes = new Set<string>();
  for (const [name, raw] of Object.entries(properties as Record<string, unknown>)) {
    if (names.has(name)) {
      // Defensive: an evaluated JS object cannot carry duplicate string keys
      // (the static scan and the compiler lane are where authored duplicate
      // keys are refused), but the runtime contract is NAME-based so a
      // non-standard properties object cannot smuggle one past the attribute
      // set, which only covers attribute-channel entries (D2).
      throw authoringError(
        IslandErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} defineIslandConfig() properties declares property "${name}" more than ` +
          'once. Keep one entry per typed props member.',
      );
    }
    names.add(name);
    if (!IDENTIFIER_NAME.test(name)) {
      throw authoringError(
        IslandErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} defineIslandConfig() property name "${name}" must be an identifier. ` +
          'Use only props member names such as label or count; the typed props parameter is ' +
          'the name/type authority and this table only adds platform facts.',
      );
    }
    const sinkReason = forbiddenSinkReason('prop', name);
    if (sinkReason !== null) {
      throw authoringError(
        IslandErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} defineIslandConfig() property name "${name}" is not an admissible ` +
          `property name: ${sinkReason}. Rename the typed props member and the sidecar entry.`,
      );
    }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw authoringError(
        IslandErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} defineIslandConfig() properties.${name} must be an object. ` +
          `Write properties: { ${name}: { reflect: true } } — or remove the entry.`,
      );
    }
    for (const key of Object.keys(raw)) {
      if (ISLAND_PROPERTY_FIELDS.has(key)) continue;
      throw authoringError(
        IslandErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} defineIslandConfig() properties.${name} does not accept "${key}". ` +
          'Use only reflect, attribute, and default. The property type comes from the typed ' +
          'props parameter, not from this table.',
      );
    }
    const entry = raw as IslandPropertyConfig;
    if (entry.reflect !== undefined && typeof entry.reflect !== 'boolean') {
      throw authoringError(
        IslandErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} defineIslandConfig() properties.${name}.reflect must be a boolean. ` +
          'Write reflect: true to reflect property writes back to the attribute, or remove it.',
      );
    }
    let attribute: string | null | undefined;
    if (entry.attribute !== undefined) {
      if (entry.attribute === false) {
        attribute = null;
      } else if (typeof entry.attribute === 'string' && entry.attribute.length > 0) {
        attribute = entry.attribute.toLowerCase();
        if (!isSafeAttributeName(attribute)) {
          throw authoringError(
            IslandErrorCode.DESCRIPTOR_SHAPE,
            `${ERROR_PREFIX} defineIslandConfig() properties.${name}.attribute ` +
              `"${entry.attribute}" is not a safe HTML attribute name. ` +
              'Use plain lowercase attribute names (no on* handlers, no forbidden sinks).',
          );
        }
      } else {
        throw authoringError(
          IslandErrorCode.DESCRIPTOR_SHAPE,
          `${ERROR_PREFIX} defineIslandConfig() properties.${name}.attribute must be a string ` +
            'or false. Write attribute: "data-label" to rename the attribute, or attribute: ' +
            'false for a property with no attribute channel.',
        );
      }
    }
    if (
      entry.default !== undefined &&
      !isAdmittedIslandDefault(entry.default, 0, new Set<object>())
    ) {
      throw authoringError(
        IslandErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} defineIslandConfig() properties.${name}.default must be a static ` +
          'primitive, a recursively literal array/object graph, or a trustedHtml(...) value. ' +
          'The build validates the typed member match and trustedHtml provenance.',
      );
    }
    if (entry.reflect === true && attribute === null) {
      throw authoringError(
        IslandErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} defineIslandConfig() properties.${name} cannot reflect without an ` +
          'attribute channel. ' +
          'Remove reflect: true, or declare an attribute name instead of attribute: false.',
      );
    }
    const effectiveAttribute = attribute === undefined ? camelToKebab(name) : attribute;
    if (effectiveAttribute !== null) {
      if (attributes.has(effectiveAttribute)) {
        throw authoringError(
          IslandErrorCode.DESCRIPTOR_SHAPE,
          `${ERROR_PREFIX} defineIslandConfig() properties declare attribute ` +
            `"${effectiveAttribute}" more than once. ` +
            'Give each property a distinct attribute name (or attribute: false).',
        );
      }
      attributes.add(effectiveAttribute);
    }
  }
}

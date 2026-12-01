/**
 * The generated light-root serializer: the producer-result shape, the seeded
 * host-attribute merge, the `<tag ...>content</tag>` wrapper and the slot-anchor
 * projection every light-root SSR write goes through.
 *
 * Split out of `public-runtime.ts` (Alpha18 wave-5 size pass); every
 * declaration below is the original file's text, moved verbatim (only the
 * export keywords were added for the pipeline module). It imports no sibling
 * module in the family, so the pipeline can build on it without a cycle.
 */
import { escapeAttrValue } from '../../core/html-escape.ts';
import { FacadeErrorCode, OpenElementError } from '../../core/errors.ts';
import { substituteSlotAnchors } from '../slot-anchors.ts';
import { CompiledProgramValidationError } from '../runtime/values.ts';
import { DATA_OE_LIGHT_PROJECTION } from '../generated-element/runtime-only-host-attributes.ts';
import { normalizeHostAttributePairs } from './host-attributes.ts';

/**
 * The light-root producer's result: the serialized content plus the seeded
 * host attribute pairs (`__oeHostAttributes`) it computed but has no wrapper to
 * return. A string is the pre-existing shape and carries no pairs, so an older
 * emitted module keeps rendering byte-identically.
 */
export interface LightSsrResult {
  readonly content: string;
  readonly hostAttributes: readonly (readonly [string, string])[] | undefined;
  /**
   * The declared rows whose ONLY host wire is the JSON seed (`array`/`object`
   * rows, and since the 2026-11-23 ADR-0181 A5 amendment the property-only
   * primitives). The shell owns that set; the light writer only needs the names.
   * A caller pair addressed to one of them has no attribute channel — the
   * descriptor refuses one and `observedAttributes` never observes it — so the
   * writer must not spell it as text. Absent for the string shape (an older
   * emitted module), which keeps the pre-existing bytes.
   */
  readonly seedRows?: readonly string[];
}

export function lightResult(rendered: unknown, lane: string, tag: string): LightSsrResult {
  if (typeof rendered === 'string') return { content: rendered, hostAttributes: undefined };
  if (
    rendered !== null &&
    typeof rendered === 'object' &&
    typeof (rendered as LightSsrResult).content === 'string'
  ) {
    return rendered as LightSsrResult;
  }
  throw new OpenElementError(
    `[openElement] the ${lane} generated element <${tag}> produced ${typeof rendered} instead ` +
      'of an HTML string; the compiler-emitted `__ssr` producer must always return serialized ' +
      'content.',
    { code: FacadeErrorCode.PROGRAM_MISSING, phase: 'ssr' },
  );
}

/**
 * Merge the caller's authored attribute pairs with the ones the class static
 * seeded. The seeded pair for a name REPLACES the authored one: it is the
 * canonical converted value the claim will re-read, and the JSON seed is
 * emitted only by the seeder.
 *
 * `seedRows` names the rows the JSON seed ALREADY carries — the seeder's own
 * verdict, never re-derived here. Such a row is property-only: the descriptor
 * refuses an attribute for it and `observedAttributes` never observes one, so a
 * pair naming it is not a second spelling of the row. Leaving it on the tag is
 * worse than redundant — the host writer normalizes pairs through the class
 * lane's value algebra, which is `String()` for anything that is not
 * `class`/`style`, so an array arrives as `items="[object Object],…"`. Both
 * sides are dropped for those names, and the value travels on
 * `data-oe-prop-seed` alone (the ONE channel `applyGeneratedPropSeed` reads).
 * The family is every JSON-seedable `array`/`object` row plus, since the
 * 2026-11-23 ADR-0181 A5 amendment, the property-only primitives. Primitive
 * rows with an attribute channel and static attributes keep their bytes; a row
 * the seed does not carry is untouched.
 */
export function mergeHostAttributes(
  authored: readonly (readonly [name: string, value: unknown])[] | undefined,
  seeded: readonly (readonly [string, string])[] | undefined,
  seedRows: readonly string[] | undefined,
): readonly (readonly [name: string, value: unknown])[] | undefined {
  const carried = (name: string): boolean => seedRows?.includes(name) === true;
  const authoredPairs =
    seedRows === undefined || seedRows.length === 0 || authored === undefined
      ? authored
      : authored.filter(([name]) => !carried(name));
  const seededPairs =
    seedRows === undefined || seedRows.length === 0 || seeded === undefined
      ? seeded
      : seeded.filter(([name]) => !carried(name));
  if (seededPairs === undefined || seededPairs.length === 0) return authoredPairs;
  const byName = new Map<string, unknown>();
  for (const [name, value] of authoredPairs ?? []) byName.set(name, value);
  for (const [name, value] of seededPairs) byName.set(name, value);
  return [...byName];
}

export function serializeLightGeneratedHost(
  tag: string,
  content: string,
  authoredAttributes: readonly (readonly [string, unknown])[] | undefined,
  projectedChildren?: ReadonlyMap<string, string>,
  lightProjectionIntent = false,
): string {
  const pairs = normalizeHostAttributePairs(authoredAttributes);
  const attributes = pairs.map(([name, value]) => ` ${name}="${escapeAttrValue(value)}"`).join('');
  // Claim and light-root CSS scope use the ownership marker after authored attributes.
  const children = projectSlotAnchors(content, projectedChildren);
  const hasProjectedChildren =
    lightProjectionIntent ||
    [...(projectedChildren?.values() ?? [])].some((html) => html.length > 0);
  const projectionMarker = hasProjectedChildren ? ` ${DATA_OE_LIGHT_PROJECTION}` : '';
  return `<${tag}${attributes} data-oe-light${projectionMarker}>${children}</${tag}>`;
}

/**
 * Substitute caller projections into a generated light producer's anchored slot
 * regions, translating this module's one failure shape into the serializer's
 * existing validation identity.
 *
 * The substitution itself lives in `./internal/compiled/slot-anchors.ts`: it
 * walks the producer's OWN slot-anchor comments and never inspects element
 * markup, so there is no second HTML parser here and no markup pattern match.
 */
function projectSlotAnchors(
  content: string,
  projectedChildren: ReadonlyMap<string, string> | undefined,
): string {
  const result = substituteSlotAnchors(content, projectedChildren);
  if ('path' in result) {
    throw new CompiledProgramValidationError(result.path, result.message);
  }
  return result.html;
}

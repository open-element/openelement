/**
 * The generated-element LIGHT-root SSR producer wrapper.
 *
 * A light root has no `<Name>__ssrHost` wrapper, so the class static it
 * installs is the only place left to seed its declared rows. Split out of
 * `shell.ts` (Alpha18 bigpass-l2); every body below is the original file's
 * text, moved verbatim. It folds input through the same seeder the shadow lane
 * uses, so a light and a shadow root cannot disagree about a row's server value.
 */
import { NESTED_HOST_PROPERTY } from '../runtime/nested-host.ts';
import { materialiseDefault } from './descriptor.ts';
import type { NormalizedDescriptor } from './descriptor.ts';
import {
  GENERATED_HOST_ATTRIBUTES,
  GENERATED_PROP_SEED_ROWS,
  seedGeneratedElementHostPropertiesWithoutRows,
  seedGeneratedElementHostProperties,
} from './shell-prop-seed.ts';

function produceLightContent(
  producer: () => unknown,
  props: Record<string, unknown>,
  nestedHost: unknown,
): unknown {
  return (producer as (props: unknown, host: unknown) => unknown).call(
    undefined,
    props,
    nestedHost === undefined ? undefined : { [NESTED_HOST_PROPERTY]: nestedHost },
  );
}

export function lightSsrProducerWithoutRows(
  producer: () => unknown,
): ReturnType<typeof lightSsrProducer> {
  return (input, attributes, nestedHost) => {
    const supplied =
      input !== null && typeof input === 'object' ? (input as Record<string, unknown>) : undefined;
    const seeded = seedGeneratedElementHostPropertiesWithoutRows(supplied, attributes);
    return {
      content: produceLightContent(producer, Object.create(null), nestedHost),
      hostAttributes: seeded[GENERATED_HOST_ATTRIBUTES],
      seedRows: seeded[GENERATED_PROP_SEED_ROWS],
    };
  };
}

/**
 * Wrap a light-root producer so it receives the same seeded, resolved props a
 * shadow root's `__ssrHost` gives its template.
 *
 * `input` is what an SSR caller can supply — the host attribute pairs the
 * serializer already carries, or a plain props record. Both are folded through
 * the SAME two helpers the shadow lane uses (`seedGeneratedElementHostProperties`
 * for the attribute wire, `resolveGeneratedElementProps` for the declared
 * defaults), so a light and a shadow root cannot disagree about what a row's
 * server value is.
 */
export function lightSsrProducer(
  descriptor: NormalizedDescriptor,
  producer: () => unknown,
): (
  input?: unknown,
  attributes?: readonly (readonly [string, string])[],
  /**
   * alpha16 nested-expansion: the render's nested-host expander. It is
   * forwarded to the emitted producer on the host record it already receives,
   * so a dash-tag element inside this host's markup can be expanded. Absent
   * means the producer's own literal bytes are the answer — the additive
   * contract.
   */
  nestedHost?: unknown,
) => unknown {
  return (
    input?: unknown,
    attributes?: readonly (readonly [string, string])[],
    nestedHost?: unknown,
  ) => {
    const supplied =
      input !== null && typeof input === 'object' ? (input as Record<string, unknown>) : undefined;
    // The seeder is typed against the PUBLIC property row (`default`) while the
    // shell holds the NORMALIZED one (`defaultValue`); projecting between them is
    // this wrapper's job. Passing normalized rows straight through made the
    // seeder see `default: undefined` and take its boolean-presence branch for a
    // STRING row.
    const rows = descriptor.properties.map((property) => ({
      name: property.name,
      attribute: property.attribute,
      type: property.type,
      reflect: property.reflect,
      ...(property.defaultValue !== undefined
        ? { default: property.defaultValue }
        : property.type === 'string' && property.defaultFactory !== undefined
          ? { default: property.defaultFactory }
          : {}),
    }));
    const seeded = seedGeneratedElementHostProperties(rows, supplied, attributes);
    // Resolve to the complete server props record from the ALREADY-NORMALIZED
    // rows: `resolveGeneratedElementProps` would re-normalize a descriptor this
    // shell has already built, and its `createRecipe`/`tag` requirements are the
    // emitter's contract, not something a server render should have to restate.
    // The semantics are the resolver's: a supplied row wins (each read re-reads
    // the caller's record), an omitted one uses the declared default.
    const resolved: Record<string, unknown> = Object.create(null);
    for (const property of descriptor.properties) {
      // Read through the SEEDED record, not the caller's input: the seeder is
      // what resolves an attribute-pair source and applies the declared default,
      // and it is getter-backed so each read re-reads the caller's value (the
      // per-read contract). Reading `supplied` directly would bypass the
      // attribute channel entirely.
      const hasSeeded = Object.prototype.hasOwnProperty.call(seeded, property.name);
      Object.defineProperty(resolved, property.name, {
        enumerable: true,
        configurable: false,
        get: hasSeeded
          ? () => (seeded as Record<string, unknown>)[property.name]
          : () => materialiseDefault(property),
      });
    }
    // The seeded record's non-enumerable `__oeHostAttributes` is the canonical
    // attribute channel: the declared-attribute rows AND the JSON seed for
    // `attribute: false` rows. A light root has no `<Name>__ssrHost` wrapper to
    // return it, and its serializer (unlike the DSD producer) writes the host tag
    // itself, so the pairs must ride back to that caller. Exposed as a second
    // property on the result rather than a changed return type, so the content
    // string the shadow path and every existing caller expect is unchanged.
    const content = produceLightContent(producer, resolved, nestedHost);
    const hostAttributes = (seeded as Record<string, unknown>)[GENERATED_HOST_ATTRIBUTES] as
      | readonly (readonly [string, string])[]
      | undefined;
    // The declared rows whose ONLY host wire is the JSON seed — the seeder's own
    // verdict, read off the record beside the pairs rather than re-derived. A row
    // with no attribute channel (a JSON-seedable non-primitive, or since the
    // 2026-11-23 ADR-0181 A5 amendment a property-only primitive) has exactly ONE
    // host wire (that seed); the descriptor refuses an attribute for it and
    // `observedAttributes` never observes one, so a caller pair naming it is not a
    // second spelling of the row: it is a raw value the light writer's normalizer
    // would `String()`, turning an array into `[object Object],…`. The light host
    // writer drops such a pair on both sides (the seeded list still carries the
    // caller's verbatim pair for these rows); the value reaches the claim on
    // `data-oe-prop-seed` alone. A row the seed does NOT carry stays listed
    // nowhere and keeps its bytes, so this cannot silently discard a value.
    const seedRows = ((seeded as Record<string, unknown>)[GENERATED_PROP_SEED_ROWS] ??
      []) as readonly string[];
    return { content, hostAttributes, seedRows };
  };
}

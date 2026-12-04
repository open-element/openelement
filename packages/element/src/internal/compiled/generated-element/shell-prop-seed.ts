/**
 * The generated-element host property seed: the SSR-side fold that turns a
 * descriptor's declared rows, the parent's in-process props and the host
 * attribute pairs into ONE seeded props record, plus the JSON seed wire the
 * claim re-reads.
 *
 * Split out of `shell.ts` (Alpha18 bigpass-l2); every body below is the
 * original file's text, moved verbatim. The writer here and the claim reader
 * (`applyGeneratedPropSeed` in `shell-properties.ts`) share the predicates in
 * this module, so the two halves of the wire cannot drift apart.
 */
import { camelToKebab } from '@openelement/protocol/forbidden-sinks';
import { convertFromAttribute, convertToAttribute } from '../../core/property-conversion.ts';
import { CompiledProgramValidationError } from '../runtime/values.ts';
import { GENERATED_PROP_SEED } from './runtime-only-host-attributes.ts';
import { isPrimitivePropertyType } from './descriptor.ts';
import type { GeneratedElementProperty } from './descriptor.ts';
import { hasParameterDefault } from './descriptor-properties.ts';

/** The attribute name a declared row observes (the compiler's one derivation). */
export function hostPropertyAttribute(property: GeneratedElementProperty): string | null {
  if (property.attribute === null) return null;
  return property.attribute ?? camelToKebab(property.name);
}

/**
 * Compiler-private record key carrying the merged host-attribute pairs from the
 * generated host producer's seed. The emitted `__ssrHost` wrapper and the shell
 * share this ONE literal (like the other compiler-owned `__oe_` names); authored
 * identifiers cannot carry the prefix, so it cannot collide. Non-enumerable: the
 * content record the leaf reads keeps exactly its declared keys.
 */
export const GENERATED_HOST_ATTRIBUTES = '__oeHostAttributes';

/**
 * Non-enumerable record of property names actually written to the JSON seed.
 * Use it when omitting forwarded attribute pairs. A supplied getter can defer a
 * value that the seed never carried, even for a seedable property.
 */
export const GENERATED_PROP_SEED_ROWS = '__oePropSeedRows';

// The JSON seed host attribute ({@link GENERATED_PROP_SEED}) is the shell's own
// wire: this seeder writes it, the claim reads and removes it. Its name and the
// runtime-only attribute set it belongs to are single-sourced in the DOM-free
// `runtime-only-host-attributes.ts` leaf (imported above), which the compiled
// hydration executor also reads — so the writer and the claim exemption cannot
// drift again (C-1).

/**
 * The declared NON-PRIMITIVE row types a JSON seed may carry (D-18c). The other
 * family the same seed carries is a property-only PRIMITIVE row
 * (`attribute: null`), which joins the wire under the ADR-0181 A5 amendment;
 * see {@link isJsonPropertySeedRow}, the ONE predicate both halves read.
 */
export const JSON_SEEDABLE_PROPERTY_TYPES: ReadonlySet<string> = new Set(['array', 'object']);

/**
 * The claim rejected the non-primitive prop seed. It shares the claim-mismatch
 * FAMILY (the markup and the declared rows disagree) but carries its own
 * identity because the cause is a wire fact, not a DOM-structure fact: a
 * consumer seeing this code should look at the seed payload, not at the tree.
 */
export const PROP_SEED_MISMATCH = 'OEIR_SHELL_PROP_SEED_MISMATCH';

/**
 * The SSR wire cannot carry an attribute-backed false against a default of
 * true or an unencodable JSON seed. Reject either before rendering bytes
 * that would disagree with the upgraded property.
 */
export const UNSEEDABLE_PROPERTY = 'OEIR_LEAF_UNSEEDABLE_PROPERTY';

/** The canonical primitive fallback for a declared row (same rule as the client). */
function primitiveRowFallback(property: GeneratedElementProperty): unknown {
  if (hasParameterDefault(property)) return undefined;
  return (
    property.default ?? (property.type === 'boolean' ? false : property.type === 'number' ? 0 : '')
  );
}

/**
 * The producer and claim share the JSON seed rule. Arrays, objects and
 * property-only primitives use the seed. Attribute-backed primitives already
 * have a wire and a TrustedHtml brand cannot be reconstructed from JSON.
 */
export function isJsonPropertySeedRow(property: GeneratedElementProperty): boolean {
  if (JSON_SEEDABLE_PROPERTY_TYPES.has(property.type)) return true;
  return isPrimitivePropertyType(property.type) && hostPropertyAttribute(property) === null;
}

/**
 * The host-tag channel (`__ssr('tag', { ... })`) keys a boolean row by its
 * declared ATTRIBUTE name (`{ 'flag-on': false }`), and `false` has no HTML
 * presence form: the serializer drops the pair before this fold ever sees it.
 * Against a row whose declared default is presence-true, that lost authored
 * fact would seed `true` with no diagnostic — the exact residual GH #1846
 * acceptance bullet 4 forbids ("a wrong seed must never be silent"). Return
 * the declared attribute name when the AUTHORED record holds that infidelity,
 * so the fold can fail closed before normalisation has already discarded it.
 *
 * Only an authored `false` qualifies: `true` has the presence form, `null`/
 * `undefined` are "unset" and canonically fall back to the declared default
 * (the client coercion's own rule), and a non-boolean row keeps its attribute
 * string wire.
 */
function authoredFalseAgainstPresenceTrueDefault(
  property: GeneratedElementProperty,
  supplied: Record<string, unknown>,
): string | undefined {
  if (property.type !== 'boolean' || primitiveRowFallback(property) !== true) return undefined;
  const attribute = hostPropertyAttribute(property);
  if (attribute === null) return undefined;
  const wanted = attribute.toLowerCase();
  for (const name of Object.keys(supplied)) {
    if (name.toLowerCase() !== wanted) continue;
    if (supplied[name] === false) return attribute;
  }
  return undefined;
}

/**
 * Resolve the SSR host props with the client's attribute conversion and
 * defaults. Supplied data values win over attributes. Unsupplied arrays and
 * objects keep lazy per-instance defaults and supplied getters stay deferred.
 *
 * Explicit JSON-seedable values are carried in the host's
 * {@link GENERATED_PROP_SEED} attribute so claim restores them before setup.
 * Attribute-backed values already use their attributes. Input records are
 * preserved.
 */
export function seedGeneratedElementHostProperties<P extends object = Record<string, unknown>>(
  properties: readonly GeneratedElementProperty[] | undefined,
  props: P | undefined,
  attributes: readonly (readonly [string, string])[] | undefined,
): Record<string, unknown> {
  const supplied = (props ?? {}) as Record<string, unknown>;
  const seeded: Record<string, unknown> = {};
  const pairs = attributes ?? [];
  for (const property of properties ?? []) {
    // A supplied property value (the parent's in-process channel, which also
    // travelled as a host attribute) wins over the attribute wire. It is
    // delegated LAZILY: the pre-M09-2b contract is that the producer fold never
    // executes a supplied getter, and that each leaf read reads it again — an
    // eager spread here would break both (see the non-primitive SSR host test).
    // A supplied `undefined` is NOT a supplied value: the canonical client
    // coercion resets it to the declared default, and this fold must produce the
    // same content (review B2). The fallback is applied lazily inside the getter
    // so the getter is still read per read, never during seeding.
    if (Object.prototype.hasOwnProperty.call(supplied, property.name)) {
      // Primitive rows carry a canonical default even when the descriptor omits
      // the literal: `true` -> false/0/'' per the client's own coercion. This is
      // the same undefined -> default rule the shell resolver and the client
      // property conversion apply; non-primitive rows keep the resolver/factory
      // boundary (no fabricated seed here).
      const primitiveFallback = isPrimitivePropertyType(property.type)
        ? primitiveRowFallback(property)
        : undefined;
      const parameterDefault = hasParameterDefault(property);
      Object.defineProperty(seeded, property.name, {
        enumerable: true,
        configurable: false,
        get: () => {
          const value = supplied[property.name];
          if (parameterDefault && value === null) {
            throw new CompiledProgramValidationError(
              'props',
              `${UNSEEDABLE_PROPERTY}: ${property.name} cannot carry null as an authored string parameter input.`,
            );
          }
          if (value === undefined && primitiveFallback !== undefined) return primitiveFallback;
          // The canonical BARE-ATTRIBUTE encoding: a JSX `<host rail>` lowers to
          // `"rail": ""`, and on the wire attribute presence means true. The
          // class-lane server coercion spells this rule once
          // (`public-runtime.ts` `coerceServerProp`), and this fold is the
          // generated lane's version of the same fact — a boolean row given the
          // empty string must read `true`, or the pair below would serialize
          // `false` against a presence-true wire and fail closed as unseedable.
          if (property.type === 'boolean' && value === '') return true;
          return value;
        },
      });
      continue;
    }
    // A declared NAME did not match, but the authored record may still name the
    // declared ATTRIBUTE (the host-tag channel's spelling). A `false` there was
    // already dropped by the HTML-presence normaliser, so this fold is the last
    // frame that can still see it: fail closed instead of seeding the default.
    const unrepresentableAttribute = authoredFalseAgainstPresenceTrueDefault(property, supplied);
    if (unrepresentableAttribute !== undefined) {
      throw new CompiledProgramValidationError(
        'hostAttributes',
        `${UNSEEDABLE_PROPERTY}: ${property.name} is a boolean authored false on the host ` +
          `attribute ${JSON.stringify(unrepresentableAttribute)} while its declared default ` +
          'renders as presence-true; the HTML attribute wire cannot express false, so the ' +
          'claim would re-read the default.',
      );
    }
    const propertyType = property.type;
    if (propertyType !== 'string' && propertyType !== 'number' && propertyType !== 'boolean') {
      // No attribute form and no fabricated factory default (documented above):
      // the shell resolver still supplies the client default LAZILY, so an
      // unused non-primitive row is never materialized by this fold.
      continue;
    }
    // The seed input is the DECLARED attribute only (review B3): the compiler
    // emits the row's attribute name and the parent serializer emits attributes
    // under that name. Matching `property.name` (or a lowercased property name)
    // would be a second, invented attribute dialect the client's
    // `observedAttributes` does not observe. Wire attributes are compared
    // case-insensitively (HTML attribute names are), but the DECLARED name is
    // the only candidate.
    const attribute = hostPropertyAttribute(property);
    let matched: string | undefined;
    if (attribute !== null) {
      const wantedAttribute = attribute.toLowerCase();
      for (const [name, value] of pairs) {
        if (typeof name !== 'string' || typeof value !== 'string') continue;
        if (name.toLowerCase() === wantedAttribute) {
          matched = value;
          break;
        }
      }
    }
    if (matched !== undefined) {
      seeded[property.name] =
        propertyType === 'string'
          ? matched
          : convertFromAttribute(
              { converter: propertyType, type: propertyType, default: property.default },
              matched,
            );
      continue;
    }
    // Neither the dynamic channel nor the attribute wire supplied the row: the
    // declared primitive default is the client's initial state, so the server
    // content must start from the same value.
    if (property.default !== undefined) {
      seeded[property.name] = hasParameterDefault(property) ? undefined : property.default;
    }
  }
  copySuppliedProperties(supplied, seeded);

  // M11-2 parity: project the SAME seeded record into the canonical host
  // attribute pairs the client claim re-reads. The conversion is the canonical
  // `convertToAttribute` over the descriptor row's declared type/default — never
  // a field-name guess. One read per attribute-backed declared row (a supplied
  // getter therefore runs exactly once here; leaf reads still read it again),
  // and the pair is emitted only when the serialized value differs from the
  // serialized declared default (the class lane's own host-attribute rule).
  const computed: Array<readonly [string, string]> = [];
  const computedByName = new Set<string>();
  for (const property of properties ?? []) {
    if (!isPrimitivePropertyType(property.type)) continue;
    const attribute = hostPropertyAttribute(property);
    const record = { converter: property.type, type: property.type, default: property.default };
    const fallback = primitiveRowFallback(property);
    if (attribute === null) {
      // Property-only primitive: no PER-ROW attribute carries the value to the
      // claim. Since the 2026-11-23 ADR-0181 A5 amendment it travels on the ONE
      // JSON seed instead ({@link isJsonPropertySeedRow}); emitting a pair here
      // as well would put one row on two wires. Only the attribute-backed
      // boolean presence case below is still provably divergent and fails
      // closed.
      continue;
    }
    const seededValue = seeded[property.name];
    const serialized = convertToAttribute(record as never, seededValue);
    const serializedFallback = convertToAttribute(record as never, fallback);
    if (serialized === null) {
      // `boolean false` has no presence form. If the declared default is the
      // presence-true boolean, the claim would restore `true`: fail closed.
      if (!Object.is(seededValue, fallback)) {
        throw new CompiledProgramValidationError(
          'hostAttributes',
          `${UNSEEDABLE_PROPERTY}: ${property.name} is a boolean whose false value cannot be ` +
            'expressed as an attribute while its declared default renders as presence-true; the ' +
            'claim would re-read the default.',
        );
      }
      continue;
    }
    if (serialized === serializedFallback) continue;
    const key = attribute.toLowerCase();
    computedByName.add(key);
    computed.push([attribute, serialized] as const);
  }
  const merged: Array<readonly [string, string]> = [];
  for (const [name, value] of pairs) {
    if (typeof name !== 'string' || typeof value !== 'string') continue;
    const key = name.toLowerCase();
    const replacement = computed.find((pair) => pair[0].toLowerCase() === key);
    if (replacement !== undefined) {
      merged.push(replacement);
      computedByName.delete(key);
      continue;
    }
    merged.push([name, value] as const);
  }
  for (const pair of computed) {
    if (!computedByName.has(pair[0].toLowerCase())) continue;
    merged.push(pair);
  }

  // D-18c / M11-3, extended 2026-11-23 (ADR-0181 A5 amendment): the JSON half of
  // the same seed. A row with NO attribute wire that the caller supplied is
  // serialized onto one host attribute so the claim can restore it; without this
  // the server rendered the supplied/default split while the client value
  // existed only in memory. Two row families qualify ({@link
  // isJsonPropertySeedRow}): an `array`/`object` row (D-18c), and a PROPERTY-ONLY
  // PRIMITIVE row, whose claim used to re-read the declared default and silently
  // wipe the page root's SSR content. An attribute-backed primitive is excluded:
  // its declared attribute pair already carries it. The row is read ONCE here,
  // which matches the attribute rows above — the supplied-getter "read per read"
  // contract is about the fold not running it eagerly and each leaf read
  // reading again, both still true.
  const propSeed: Record<string, unknown> = {};
  for (const property of properties ?? []) {
    if (!isJsonPropertySeedRow(property)) continue;
    if (!Object.prototype.hasOwnProperty.call(supplied, property.name)) continue;
    // NEVER execute an accessor here. The supplied-getter contract is "read per
    // read, and only when a reader asks": a data property is safe to read once
    // for the seed, but a getter must be deferred to the content leaf, exactly
    // as the fold below does. A caller passing a getter therefore gets no seed —
    // the content still renders their value, and the claim keeps the declared
    // default, which is the pre-amendment behaviour rather than a silent
    // double-read (recorded as still-unseeded in the ADR-0181 A5 amendment).
    const own = Object.getOwnPropertyDescriptor(supplied, property.name);
    if (own === undefined || !('value' in own)) continue;
    let value = own.value;
    if (value === undefined) continue;
    // A supplied value EQUAL to the declared default still seeds. This is the
    // D-18c rule for the non-primitive family, and the reason is structural, not
    // convenience: the seed payload and `__oePropSeedRows` are decided together,
    // so a row named "the seed carries it" must actually be in the payload, and
    // the single source of "supplied" is the caller's own record — a default
    // comparison here would be a second, looser rule the claim cannot check.
    // The cost is one redundant row on the wire; the claim writes the declared
    // default it would have re-read anyway.
    // The BARE-BOOLEAN encoding must be normalized to the fact the content fold
    // renders: a supplied `""` (JSX `<host flag>`) reads `true` there (see the
    // fold above), while the claim's `Boolean('')` would restore `false`. One
    // conversion, and the wire carries the content's value.
    if (property.type === 'boolean' && value === '') value = true;
    // JSON is the wire: a value that cannot round-trip would arrive as a
    // different fact, so refuse rather than silently degrade to the default.
    let encoded: string;
    try {
      encoded = JSON.stringify(value);
    } catch {
      throw new CompiledProgramValidationError(
        'props',
        `${UNSEEDABLE_PROPERTY}: ${property.name} is declared property-only but its supplied ` +
          'value is not JSON-encodable, so the JSON seed cannot carry it faithfully.',
      );
    }
    if (encoded === undefined) {
      throw new CompiledProgramValidationError(
        'props',
        `${UNSEEDABLE_PROPERTY}: ${property.name} is declared property-only but its supplied ` +
          `value serializes to ${String(encoded)} under JSON; the seed would not round-trip.`,
      );
    }
    propSeed[property.name] = value;
  }
  if (Object.keys(propSeed).length > 0) {
    // One host attribute, one JSON document. The attribute name is
    // compiler-owned (`data-oe-` prefix, reserved), which is also what lets the
    // claim treat it as a shell-owned slot instead of a static-seed entry.
    merged.push([GENERATED_PROP_SEED, JSON.stringify(propSeed)] as const);
  }

  // A supplied prop wins over the attribute wire for CONTENT; the same precedence
  // applies to the host tag so the SSR markup and the claim seed cannot disagree.
  // No computed pair and no caller attributes keeps the historical shape (the
  // emitted wrapper then falls back to the caller attributes verbatim).
  Object.defineProperty(seeded, GENERATED_HOST_ATTRIBUTES, {
    value: merged.length === 0 ? undefined : merged,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  // The rows this seed actually carries, beside the pairs. A row with no
  // attribute channel has exactly ONE host wire — this seed — so a caller pair
  // naming it must not become text on the host tag. Only the seeder can name
  // that set honestly (it is the code that decided what the payload holds), and
  // a consumer re-deriving it from the descriptor would be a second, looser
  // rule that also dropped a row supplied through no channel at all.
  Object.defineProperty(seeded, GENERATED_PROP_SEED_ROWS, {
    value: Object.keys(propSeed),
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return seeded;
}

function copySuppliedProperties(
  supplied: Record<string, unknown>,
  seeded: Record<string, unknown>,
): void {
  // A property the descriptor does not declare is not a content input; keep the
  // historical pass-through so a supplied extra value is still readable by the
  // leaf exactly as before, again without executing its getter eagerly.
  for (const name of Object.keys(supplied)) {
    if (Object.prototype.hasOwnProperty.call(seeded, name)) continue;
    Object.defineProperty(seeded, name, {
      enumerable: true,
      configurable: false,
      get: () => supplied[name],
    });
  }
}

/** Seed a rowless shadow producer with the same lazy pass-through props. */
export function seedGeneratedElementHostPropertiesWithoutRows<
  P extends object = Record<string, unknown>,
>(
  props: P | undefined,
  attributes: readonly (readonly [string, string])[] | undefined,
): Record<string, unknown> {
  const seeded = {};
  copySuppliedProperties((props ?? {}) as Record<string, unknown>, seeded);
  const merged: Array<readonly [string, string]> = [];
  for (const [name, value] of attributes ?? []) {
    if (typeof name === 'string' && typeof value === 'string') merged.push([name, value]);
  }
  Object.defineProperty(seeded, GENERATED_HOST_ATTRIBUTES, {
    value: merged.length === 0 ? undefined : merged,
  });
  Object.defineProperty(seeded, GENERATED_PROP_SEED_ROWS, { value: [] });
  return seeded;
}

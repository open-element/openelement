/**
 * The compiler-private descriptor for one generated element: normalization
 * (tag/root/styles/defaults validation plus the declared property-row table)
 * and the SSR props resolver the generated `<Name>__ssrHost` calls.
 *
 * The descriptor family is split by concern under the same `descriptor-`
 * prefix (Alpha18 wave-5 size pass); `descriptor.ts` stays the stable import
 * target of the generated-element sibling modules and keeps the entry's
 * exported surface identical: the same names, re-exported from the module
 * that now owns each one.
 *
 * - `descriptor-contract.ts` — the property/host/descriptor record shapes and
 *   the shared error identity;
 * - `descriptor-core.ts` — generic descriptor normalization shared by the
 *   rowless, scalar and full property runtimes;
 * - `descriptor-scalar.ts` — the lightweight primitive-row validation and
 *   conversion shared by the scalar and full property runtimes;
 * - `descriptor-properties.ts` — full declared-property normalization, default
 *   materialisation and write guards (including the non-primitive family);
 * - `descriptor.ts` (this module) — full descriptor normalization and SSR props
 *   resolution.
 */
import { RUNTIME_MESSAGES_ENABLED as verbose } from '@openelement/protocol/errors';
import { descriptorError, isPrimitivePropertyType } from './descriptor-contract.ts';
import {
  coercePropertyWrite,
  materialiseDefault,
  normalizeProperty,
} from './descriptor-properties.ts';
import type {
  GeneratedElementDescriptor,
  NormalizedDescriptor,
  NormalizedProperty,
} from './descriptor-contract.ts';
import { normalizeDescriptorWithRows, type NormalizedRows } from './descriptor-core.ts';

/**
 * Descriptor normalization is memoized by descriptor object identity — the
 * same contract as `runtime-program.ts`'s `normalizedByProgram`: a generated
 * module evaluates its `__oeElementDescriptor` literal once (the compiler
 * emits it as a module-level `const`; "the descriptor rows emitted above ARE
 * the input"), so every SSR render of that element — the emitted
 * `<Name>__ssrHost` resolves props per render — and the one class-definition
 * pass reuse the same normalized descriptor instead of re-running the
 * authoring-shape validation family and rebuilding the camelCase→kebab
 * attribute derivation and the per-name/attribute maps per render.
 *
 * The key is the descriptor object; there is no invalidation: the normalized
 * result is a pure function of the descriptor rows, and a descriptor mutated
 * after its first successful normalization is not re-normalized (descriptors
 * are compiler-built module literals, never mutable request inputs). The
 * normalized descriptor is read-only by contract — consumers read rows and
 * maps, never mutate them, and per-render/per-instance state (lazy defaults,
 * signal values) is allocated fresh downstream. Failures are not memoized: an
 * invalid descriptor re-validates and re-throws on every call, so rejection
 * behavior is unchanged.
 */
const normalizedByDescriptor = new WeakMap<GeneratedElementDescriptor, NormalizedDescriptor>();

export function normalizeDescriptor(descriptor: GeneratedElementDescriptor): NormalizedDescriptor {
  const cached = normalizedByDescriptor.get(descriptor);
  if (cached !== undefined) return cached;
  const normalized = normalizeDescriptorWithRows(descriptor, normalizeDeclaredProperties);
  normalizedByDescriptor.set(descriptor, normalized);
  return normalized;
}

function normalizeDeclaredProperties(
  rows: GeneratedElementDescriptor['properties'],
): NormalizedRows {
  const properties = (rows ?? []).map(normalizeProperty);
  const byName = new Map<string, NormalizedProperty>();
  const byAttribute = new Map<string, NormalizedProperty>();
  for (const property of properties) {
    if (byName.has(property.name)) {
      descriptorError(verbose && `duplicate property "${property.name}"`);
    }
    byName.set(property.name, property);
    if (property.attribute !== null) {
      if (byAttribute.has(property.attribute)) {
        descriptorError(verbose && `duplicate attribute "${property.attribute}"`);
      }
      byAttribute.set(property.attribute, property);
    }
  }
  return { properties, byAttribute };
}

/**
 * One lazy, memoised default for one declared row of one SSR render. The
 * factory/brand runs at most once, and only when the leaf actually reads the
 * row; an unused declared row is never materialised.
 */
function lazyDefaultFor(property: NormalizedProperty): () => unknown {
  let materialised = false;
  let value: unknown;
  return () => {
    if (!materialised) {
      materialised = true;
      value = materialiseDefault(property);
    }
    return value;
  };
}

/**
 * Fold one in-process props record into a complete server-render props record.
 *
 * The record is getter-backed so the approved per-read props contract survives
 * the fold:
 * - a supplied row's getter delegates to the caller's record on every read
 *   (supplied array/object values stay caller-owned references; trustedHtml
 *   values are brand-checked on read; a supplied getter is never executed by
 *   the resolver itself, so an unused supplied row has no side effect);
 * - an omitted row (or a supplied row whose read yields `undefined`) uses a
 *   lazy memoised default: the generated factory/brand runs at most once per
 *   render and only if the leaf reads it;
 * - readers see a null-prototype record, and no row is ever assigned through
 *   `__proto__`-sensitive assignment.
 *
 * The generated `<Name>__ssrHost` calls this helper with the descriptor +
 * caller props; M11 owns producing that in-process record. The non-primitive
 * JSON seed is the SEEDER's channel (`data-oe-prop-seed`, produced by
 * `seedGeneratedElementHostProperties` and restored by the claim), never a
 * second value wire invented here.
 */
export function resolveGeneratedElementProps<P extends object = Record<string, unknown>>(
  descriptor: GeneratedElementDescriptor<P>,
  props?: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const normalized = normalizeDescriptor(descriptor as GeneratedElementDescriptor);
  const resolved: Record<string, unknown> = Object.create(null);
  for (const property of normalized.properties) {
    const defaultForRow = lazyDefaultFor(property);
    const supplied =
      props !== undefined && Object.prototype.hasOwnProperty.call(props, property.name);
    const readSupplied = (): unknown => {
      const value = props![property.name];
      if (value === undefined) return defaultForRow();
      return isPrimitivePropertyType(property.type) ? value : coercePropertyWrite(property, value);
    };
    Object.defineProperty(resolved, property.name, {
      enumerable: true,
      configurable: false,
      get: supplied ? readSupplied : defaultForRow,
    });
  }
  return resolved;
}

export type {
  FormMapping,
  GeneratedElementDescriptor,
  GeneratedElementHost,
  GeneratedElementInstanceHost,
  GeneratedElementProperty,
  GeneratedElementPropertyType,
  NormalizedDescriptor,
  NormalizedProperty,
} from './descriptor-contract.ts';
export { descriptorError, isPrimitivePropertyType } from './descriptor-contract.ts';
export { coercePropertyWrite, materialiseDefault } from './descriptor-properties.ts';
export {
  assertGeneratedElementTag,
  assertGeneratedLightFocus,
  normalizeGeneratedStyles,
  normalizeRowlessDescriptor,
} from './descriptor-core.ts';

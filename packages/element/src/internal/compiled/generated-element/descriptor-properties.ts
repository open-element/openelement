/**
 * The declared-property runtime for a generated element: row normalization
 * (name/attribute/default validation), default materialisation and the
 * property-write guards for the property-only non-primitive family.
 *
 * Split out of `descriptor.ts` (Alpha18 wave-5 size pass); every declaration
 * below is the original file's text, moved verbatim. The descriptor
 * normalization in `descriptor.ts` consumes `normalizeProperty`; this module
 * never imports `descriptor.ts`, so the family stays acyclic.
 */
import { frameworkError, RUNTIME_MESSAGES_ENABLED as verbose } from '@openelement/protocol/errors';
import { coercePropertyValue } from '../../core/property-conversion.ts';
import { isTrustedHtmlValue, trustedHtml } from '../../core/security.ts';
import {
  descriptorError,
  isPrimitivePropertyType,
  type GeneratedElementProperty,
  type NormalizedProperty,
} from './descriptor-contract.ts';
import {
  hasParameterDefault,
  normalizePrimitivePropertyFields,
  validatePropertyIdentity,
} from './descriptor-scalar.ts';

const PROPERTY_TYPES: ReadonlySet<string> = new Set([
  'string',
  'number',
  'boolean',
  'array',
  'object',
  'trustedHtml',
]);
export { hasParameterDefault };

/** Internal write guards for the property-only non-primitive family. */
const PROPERTY_TYPE_MISMATCH = 'OEIR_SHELL_PROPERTY_TYPE_MISMATCH';
const UNTRUSTED_HTML_PROPERTY = 'OEIR_SHELL_UNTRUSTED_HTML_PROPERTY';

export function normalizeProperty(property: GeneratedElementProperty): NormalizedProperty {
  validatePropertyIdentity(property);
  const name = property.name;
  if (!PROPERTY_TYPES.has(property.type)) {
    descriptorError(verbose && `property "${name}" has unsupported type ${String(property.type)}`);
  }
  if (isPrimitivePropertyType(property.type)) {
    return normalizePrimitivePropertyFields(property);
  }

  // Property-only retention: no attribute/JSON channel, no reflection, an
  // explicit default carrier, and a write that never promotes an arbitrary
  // value (plain object/string) into trustedHtml.
  if (property.attribute !== null) {
    descriptorError(
      verbose &&
        `property "${name}" type ${property.type} is property-only and must declare ` +
          'attribute: null (no attribute or JSON wire exists for it)',
    );
  }
  if (property.reflect === true) {
    descriptorError(
      verbose && `property "${name}" type ${property.type} cannot reflect: it has no attribute`,
    );
  }
  if (property.type === 'trustedHtml') {
    if (typeof property.default !== 'string') {
      descriptorError(
        verbose &&
          `property "${name}" trustedHtml default must be the generated literal HTML string`,
      );
    }
    return {
      name,
      attribute: null,
      type: property.type,
      reflect: false,
      defaultHtml: property.default,
    };
  }
  if (typeof property.default !== 'function') {
    descriptorError(
      verbose &&
        `property "${name}" ${property.type} default must be a generated fresh-literal factory ` +
          '(the descriptor never holds a mutable module-level default)',
    );
  }
  return {
    name,
    attribute: null,
    type: property.type,
    reflect: false,
    defaultFactory: property.default as () => unknown,
  };
}

/** Materialise one property's default for one owner (instance or SSR render). */
export function materialiseDefault(property: NormalizedProperty): unknown {
  if (property.defaultFactory !== undefined) return property.defaultFactory();
  if (property.type === 'trustedHtml') return trustedHtml(property.defaultHtml ?? '');
  return property.defaultValue;
}

/**
 * The write guard for one declared property. Primitives keep the landed
 * coercion; array/object accept only a caller-owned value of the declared
 * shape (preserved by reference, never cloned); trustedHtml accepts only a
 * value this module branded (a plain `{ html }` object or a string fails
 * closed).
 */
export function coercePropertyWrite(property: NormalizedProperty, value: unknown): unknown {
  if (property.type === 'array') {
    if (!Array.isArray(value)) {
      throw frameworkError(
        PROPERTY_TYPE_MISMATCH,
        verbose
          ? `[generated-element] property "${property.name}" expects an array value`
          : PROPERTY_TYPE_MISMATCH,
        { phase: 'csr' },
      );
    }
    return value;
  }
  if (property.type === 'object') {
    const prototype =
      typeof value === 'object' && value !== null ? Object.getPrototypeOf(value) : undefined;
    if (
      typeof value !== 'object' ||
      value === null ||
      Array.isArray(value) ||
      (prototype !== Object.prototype && prototype !== null)
    ) {
      throw frameworkError(
        PROPERTY_TYPE_MISMATCH,
        verbose
          ? `[generated-element] property "${property.name}" expects a plain object value`
          : PROPERTY_TYPE_MISMATCH,
        { phase: 'csr' },
      );
    }
    return value;
  }
  if (property.type === 'trustedHtml') {
    if (!isTrustedHtmlValue(value)) {
      throw frameworkError(
        UNTRUSTED_HTML_PROPERTY,
        verbose
          ? `[generated-element] property "${property.name}" requires a value created by ` +
              'trustedHtml(); a plain object or string is not promoted'
          : UNTRUSTED_HTML_PROPERTY,
        { phase: 'csr' },
      );
    }
    return value;
  }
  return coercePropertyValue(property.conversion!, value);
}

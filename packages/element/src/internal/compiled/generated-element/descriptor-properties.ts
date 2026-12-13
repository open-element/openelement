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
import {
  camelToKebab,
  forbiddenSinkReason,
  isSafeAttributeName,
} from '@openelement/protocol/forbidden-sinks';
import {
  AuthoringErrorCode,
  frameworkError,
  RUNTIME_MESSAGES_ENABLED as verbose,
} from '@openelement/protocol/errors';
import {
  coercePropertyValue,
  type PropertyConversionRecord,
} from '../../core/property-conversion.ts';
import { isTrustedHtmlValue, trustedHtml } from '../../core/security.ts';
import {
  descriptorError,
  type GeneratedElementProperty,
  type NormalizedProperty,
} from './descriptor-contract.ts';

const PROPERTY_TYPES: ReadonlySet<string> = new Set([
  'string',
  'number',
  'boolean',
  'array',
  'object',
  'trustedHtml',
]);
/**
 * The compiler uses the existing factory carrier for two authored shapes: a string member with an
 * authored parameter default (`{ label = 'ready' }`, no sidecar default) and an optional string
 * member with no default anywhere (`{ label }: { label?: string }`). Both stay `undefined` until a
 * consumer supplies a value; a number or boolean row has no such carrier. Previous runtimes reject
 * this row during descriptor admission instead of silently substituting the string zero.
 */
export function hasParameterDefault(property: GeneratedElementProperty): boolean {
  return property.type === 'string' && typeof property.default === 'function';
}

/**
 * Property names that would replace platform/lifecycle surface on the element
 * prototype. A descriptor that asks for one is a compiler bug, not a fallback.
 */
const RESERVED_PROPERTY_NAMES: ReadonlySet<string> = new Set([
  'constructor',
  'connectedCallback',
  'disconnectedCallback',
  'attributeChangedCallback',
  'adoptedCallback',
  'observedAttributes',
  'dispose',
  'formAssociatedCallback',
  'formResetCallback',
  'formStateRestoreCallback',
  'formDisabledCallback',
]);

/** Internal write guards for the property-only non-primitive family. */
const PROPERTY_TYPE_MISMATCH = 'OEIR_SHELL_PROPERTY_TYPE_MISMATCH';
const UNTRUSTED_HTML_PROPERTY = 'OEIR_SHELL_UNTRUSTED_HTML_PROPERTY';

export function normalizeProperty(property: GeneratedElementProperty): NormalizedProperty {
  const name = property.name;
  if (typeof name !== 'string' || name.length === 0) {
    descriptorError(verbose && 'property name must be a non-empty string');
  }
  if (RESERVED_PROPERTY_NAMES.has(name)) {
    descriptorError(
      verbose && `property name "${name}" collides with the element lifecycle surface`,
    );
  }
  const sinkReason = forbiddenSinkReason('prop', name);
  if (sinkReason !== null) {
    descriptorError(verbose && `property name "${name}" is not admissible: ${sinkReason}`);
  }
  if (!PROPERTY_TYPES.has(property.type)) {
    descriptorError(verbose && `property "${name}" has unsupported type ${String(property.type)}`);
  }

  if (property.type === 'array' || property.type === 'object' || property.type === 'trustedHtml') {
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

  let attribute: string | null;
  if (property.attribute === undefined) {
    attribute = camelToKebab(name);
  } else if (property.attribute === null) {
    attribute = null;
  } else if (typeof property.attribute === 'string' && property.attribute.length > 0) {
    attribute = property.attribute.toLowerCase();
  } else {
    descriptorError(verbose && `property "${name}" has an invalid attribute name`);
  }

  if (attribute !== null && !isSafeAttributeName(attribute)) {
    descriptorError(
      verbose && `property "${name}" attribute "${attribute}" is not a safe HTML attribute name`,
      AuthoringErrorCode.UNSAFE_ATTRIBUTE_NAME,
      'validation',
    );
  }
  const defaultForType: string | number | boolean =
    property.type === 'boolean' ? false : property.type === 'number' ? 0 : '';
  const rawDefault = property.default;
  const parameterDefault = hasParameterDefault(property);
  if (parameterDefault && typeof rawDefault === 'function' && rawDefault() !== undefined) {
    descriptorError(
      verbose &&
        `property "${name}" default must be a string primitive value; the parameter default carrier must return undefined`,
    );
  }
  if (
    !parameterDefault &&
    rawDefault !== undefined &&
    typeof rawDefault !== 'string' &&
    typeof rawDefault !== 'number' &&
    typeof rawDefault !== 'boolean'
  ) {
    descriptorError(
      verbose &&
        `property "${name}" default must be a ${property.type} primitive value; a factory/literal ` +
          'carrier belongs only to a property-only non-primitive row',
    );
  }
  const defaultValue = parameterDefault
    ? undefined
    : typeof rawDefault === 'string' ||
        typeof rawDefault === 'number' ||
        typeof rawDefault === 'boolean'
      ? rawDefault
      : defaultForType;
  if (!parameterDefault && typeof defaultValue !== property.type) {
    descriptorError(
      verbose &&
        `property "${name}" default must be a ${property.type}, got ${typeof defaultValue}`,
    );
  }
  if (property.reflect === true && attribute === null) {
    descriptorError(verbose && `property "${name}" requests reflection but declares no attribute`);
  }

  const conversion: PropertyConversionRecord = {
    type: property.type,
    converter: property.type,
    default: defaultValue,
  };

  return {
    name,
    attribute,
    type: property.type,
    reflect: property.reflect === true,
    ...(defaultValue === undefined ? {} : { defaultValue }),
    ...(parameterDefault ? { defaultFactory: () => undefined } : {}),
    conversion,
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
        `[generated-element] property "${property.name}" expects an array value`,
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
        `[generated-element] property "${property.name}" expects a plain object value`,
        { phase: 'csr' },
      );
    }
    return value;
  }
  if (property.type === 'trustedHtml') {
    if (!isTrustedHtmlValue(value)) {
      throw frameworkError(
        UNTRUSTED_HTML_PROPERTY,
        `[generated-element] property "${property.name}" requires a value created by ` +
          'trustedHtml(); a plain object or string is not promoted',
        { phase: 'csr' },
      );
    }
    return value;
  }
  return coercePropertyValue(property.conversion!, value);
}

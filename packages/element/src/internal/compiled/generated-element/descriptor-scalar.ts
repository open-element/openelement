/**
 * The lightweight scalar property contract: identity/default validation and
 * conversion for attribute-backed `string | number | boolean` rows.
 *
 * This module is the dependency-free half shared by the full declared-property
 * runtime and the production scalar runtime. It never imports the trusted-HTML
 * capability, the JSON property seed or the non-primitive write guards, so a
 * scalar-only island can tree-shake those subsystems out of its bundle.
 */
import {
  camelToKebab,
  forbiddenSinkReason,
  isSafeAttributeName,
} from '@openelement/protocol/forbidden-sinks';
import {
  AuthoringErrorCode,
  RUNTIME_MESSAGES_ENABLED as verbose,
} from '@openelement/protocol/errors';
import {
  coercePropertyValue,
  type PropertyConversionRecord,
} from '../../core/property-conversion.ts';
import {
  descriptorError,
  isPrimitivePropertyType,
  type GeneratedElementProperty,
  type NormalizedProperty,
} from './descriptor-contract.ts';

/**
 * Base property names that would replace platform/lifecycle surface on the
 * element prototype. Form lifecycle names are reserved by the form feature
 * only (it is the code that installs those hooks).
 */
const RESERVED_PROPERTY_NAMES: ReadonlySet<string> = new Set([
  'constructor',
  'connectedCallback',
  'disconnectedCallback',
  'attributeChangedCallback',
  'adoptedCallback',
  'observedAttributes',
  'dispose',
]);

/**
 * The compiler uses the factory carrier for two authored shapes: a string
 * member with an authored parameter default (`{ label = 'ready' }`, no sidecar
 * default) and an optional string member with no default anywhere
 * (`{ label }: { label?: string }`). Both stay `undefined` until a consumer
 * supplies a value.
 */
export function hasParameterDefault(property: GeneratedElementProperty): boolean {
  return property.type === 'string' && typeof property.default === 'function';
}

/** Validate the name/identity rules shared by every declared row type. */
export function validatePropertyIdentity(property: GeneratedElementProperty): void {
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
}

/** Normalize the type/attribute/default fields of one primitive row. */
export function normalizePrimitivePropertyFields(
  property: GeneratedElementProperty,
): NormalizedProperty {
  const name = property.name;
  const type = property.type as 'string' | 'number' | 'boolean';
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
    type === 'boolean' ? false : type === 'number' ? 0 : '';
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
  if (!parameterDefault && typeof defaultValue !== type) {
    descriptorError(
      verbose && `property "${name}" default must be a ${type}, got ${typeof defaultValue}`,
    );
  }
  if (property.reflect === true && attribute === null) {
    descriptorError(verbose && `property "${name}" requests reflection but declares no attribute`);
  }

  const conversion: PropertyConversionRecord = {
    type,
    converter: type,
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

/** Normalize one attribute-backed scalar row for the lightweight runtime. */
export function normalizeScalarProperty(property: GeneratedElementProperty): NormalizedProperty {
  validatePropertyIdentity(property);
  if (!isPrimitivePropertyType(property.type)) {
    descriptorError(
      verbose && `property "${property.name}" has unsupported type ${String(property.type)}`,
    );
  }
  return normalizePrimitivePropertyFields(property);
}

/** Materialise one scalar property default (never the trusted-HTML brand). */
export function materialiseScalarDefault(property: NormalizedProperty): unknown {
  if (property.defaultFactory !== undefined) return property.defaultFactory();
  return property.defaultValue;
}

/** Coerce one write for a primitive row (the full runtime's primitive branch). */
export function coerceScalarPropertyWrite(property: NormalizedProperty, value: unknown): unknown {
  return coercePropertyValue(property.conversion!, value);
}

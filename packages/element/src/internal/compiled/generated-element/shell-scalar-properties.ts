/**
 * The production scalar property runtime: declared `string | number | boolean`
 * rows that all have an attribute channel. It keeps the exact write/reflect/
 * pre-upgrade/form semantics of the full runtime while avoiding every
 * dependency the production scalar island does not need: the JSON prop seed,
 * `shell-prop-seed.ts`, `trustedHtml`/`security.ts`, and the full
 * `descriptor-properties.ts` non-primitive guards.
 */
import { frameworkError, RUNTIME_MESSAGES_ENABLED as verbose } from '@openelement/protocol/errors';
import { convertFromAttribute, convertToAttribute } from '../../core/property-conversion.ts';
import { FirstErrorSink } from '../first-error.ts';
import {
  descriptorError,
  isPrimitivePropertyType,
  type NormalizedProperty,
} from './descriptor-contract.ts';
import { normalizeDescriptorWithRows } from './descriptor-core.ts';
import {
  coerceScalarPropertyWrite,
  materialiseScalarDefault,
  normalizeScalarProperty,
} from './descriptor-scalar.ts';
import type { GeneratedElementDescriptor, NormalizedDescriptor } from './descriptor-contract.ts';
import { runFeatureHooks, statesForFeature } from './feature-hooks.ts';
import type { ElementState, GeneratedElementPropertyFeature } from './shell-state.ts';
import { PRE_UPGRADE_PROPERTY_LOCKED, stateOf } from './shell-state.ts';
import { NO_LIVE_SCOPE_SIGNAL } from './shell-channels.ts';
import type { PropertyRuntime } from './shell-properties.ts';

function normalizeScalarDescriptor(descriptor: GeneratedElementDescriptor): NormalizedDescriptor {
  return normalizeDescriptorWithRows(descriptor, (rows) => {
    const properties = (rows ?? []).map(normalizeScalarProperty);
    const byAttribute = new Map<string, NormalizedProperty>();
    const byName = new Set<string>();
    for (const property of properties) {
      if (byName.has(property.name)) {
        descriptorError(verbose && `duplicate property "${property.name}"`);
      }
      byName.add(property.name);
      if (property.attribute === null) {
        descriptorError(
          verbose && `property "${property.name}" has no attribute channel for the scalar runtime`,
        );
      }
      if (byAttribute.has(property.attribute)) {
        descriptorError(verbose && `duplicate attribute "${property.attribute}"`);
      }
      byAttribute.set(property.attribute, property);
    }
    return { properties, byAttribute };
  });
}

function reflectProperty(
  element: HTMLElement,
  state: ElementState,
  property: NormalizedProperty,
  value: unknown,
): void {
  if (property.attribute === null || property.conversion === undefined) return;
  const serialized = convertToAttribute(property.conversion, value);
  state.reflecting = true;
  try {
    if (serialized === null) element.removeAttribute(property.attribute);
    else element.setAttribute(property.attribute, serialized);
  } finally {
    state.reflecting = false;
  }
}

function notifyPropertyChange(element: HTMLElement, state: ElementState, name: string): void {
  const listeners = state.propertyChangeCallbacks;
  if (listeners.length === 0) return;
  const signal = state.instance?.signal ?? NO_LIVE_SCOPE_SIGNAL;
  const event = {
    host: element,
    signal,
    name,
    value: state.tracked.read(name),
    get states(): CustomStateSet {
      return statesForFeature(state, element);
    },
  };
  const failures = new FirstErrorSink();
  for (const listener of [...listeners]) failures.run(() => listener(event));
  failures.throwIfFailed();
}

function setProperty(
  element: HTMLElement,
  state: ElementState,
  property: NormalizedProperty,
  next: unknown,
  reflect: boolean,
): void {
  if (!state.tracked.set(property.name, next)) return;
  if (reflect && property.reflect) reflectProperty(element, state, property, next);
  state.form?.syncProperty(property);
  notifyPropertyChange(element, state, property.name);
  runFeatureHooks(state, 'refreshState');
}

function reconcilePreUpgradeProperties(element: HTMLElement, state: ElementState): void {
  if (state.ownPropertiesReconciled) return;
  const record = element as unknown as Record<string, unknown>;
  const pending: Array<{ property: NormalizedProperty; value: unknown }> = [];
  for (const property of state.descriptor.properties) {
    if (!Object.prototype.hasOwnProperty.call(element, property.name)) continue;
    const descriptor = Object.getOwnPropertyDescriptor(element, property.name);
    if (descriptor === undefined || !('value' in descriptor)) continue;
    if (descriptor.configurable === false) {
      throw frameworkError(
        PRE_UPGRADE_PROPERTY_LOCKED,
        verbose
          ? `[generated-element] pre-upgrade own property "${property.name}" is non-configurable; ` +
              'the shell cannot reconcile it with the generated accessor.'
          : PRE_UPGRADE_PROPERTY_LOCKED,
        { phase: 'csr' },
      );
    }
    pending.push({ property, value: descriptor.value });
  }
  for (const { property, value } of pending) {
    delete record[property.name];
    if (value === null || value === undefined) continue;
    if (isPrimitivePropertyType(property.type) && value === property.defaultValue) continue;
    const next = coerceScalarPropertyWrite(property, value);
    setProperty(element, state, property, next, true);
  }
  state.ownPropertiesReconciled = true;
}

function restoreReflectedDefault(
  element: HTMLElement,
  state: ElementState,
  property: NormalizedProperty,
): void {
  if (!property.reflect || property.attribute === null || property.conversion === undefined) return;
  const serialized = convertToAttribute(property.conversion, state.tracked.read(property.name));
  if (serialized === null) return;
  if (element.getAttribute(property.attribute) === serialized) return;
  state.reflecting = true;
  try {
    element.setAttribute(property.attribute, serialized);
  } finally {
    state.reflecting = false;
  }
}

function applyAttribute(
  element: HTMLElement,
  state: ElementState,
  property: NormalizedProperty,
  raw: string | null,
): void {
  if (!isPrimitivePropertyType(property.type) || property.conversion === undefined) return;
  const next =
    raw === null ? property.defaultValue : convertFromAttribute(property.conversion, raw);
  setProperty(element, state, property, next, false);
  if (raw === null) restoreReflectedDefault(element, state, property);
}

function applyDeclaredAttribute(
  element: HTMLElement,
  state: ElementState,
  name: string,
  value: string | null,
): void {
  if (state.reflecting) return;
  const property = state.descriptor.byAttribute.get(name.toLowerCase());
  if (property === undefined) return;
  applyAttribute(element, state, property, value);
}

function installDeclaredAccessors(
  prototype: HTMLElement,
  properties: readonly NormalizedProperty[],
): void {
  for (const property of properties) {
    Object.defineProperty(prototype, property.name, {
      configurable: true,
      enumerable: false,
      get(this: HTMLElement): unknown {
        return stateOf(this).tracked.read(property.name);
      },
      set(this: HTMLElement, value: unknown): void {
        const state = stateOf(this);
        const next = coerceScalarPropertyWrite(property, value);
        setProperty(this, state, property, next, true);
      },
    });
  }
}

function writeDeclaredFormValue(
  element: HTMLElement,
  state: ElementState,
  property: NormalizedProperty,
  next: string,
): void {
  setProperty(element, state, property, next, false);
  reflectProperty(element, state, property, next);
}

function initializeDeclaredProperties(
  descriptor: NormalizedDescriptor,
  initial: Record<string, unknown>,
): Set<string> | null {
  for (const property of descriptor.properties) {
    initial[property.name] = materialiseScalarDefault(property);
  }
  return null;
}

const propertyRuntime: PropertyRuntime = {
  normalize: normalizeScalarDescriptor,
  initialize: initializeDeclaredProperties,
  reconcile: reconcilePreUpgradeProperties,
  applySeed: () => {},
  applyAttribute: applyDeclaredAttribute,
  install: installDeclaredAccessors,
  writeFormValue: writeDeclaredFormValue,
  lightSsr: () => undefined,
};

/** Runtime feature token for generated elements with declared scalar properties. */
export const generatedElementScalarProperties: GeneratedElementPropertyFeature =
  propertyRuntime as PropertyRuntime & GeneratedElementPropertyFeature;

export { propertyRuntime };

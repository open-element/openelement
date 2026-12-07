/**
 * The generated-element declared-property runtime: creation of the initial
 * tracked props record, the one write path (value + reflection + change
 * notification + context refresh), the pre-upgrade reconciliation, the JSON
 * seed restore, and the prototype accessors/form hooks installed for a declared
 * row set.
 *
 * Split out of `shell.ts` (Alpha18 bigpass-l2); every body below is the
 * original file's text, moved verbatim. The pieces this module needs from the
 * connect/lifecycle/attribute side (ElementInternals attachment) live in
 * `shell-channels.ts`; the seeding predicates live in `shell-prop-seed.ts`; the
 * light-root producer it installs comes from `shell-light-ssr.ts`.
 */
import { CompiledStyleScope } from '../../../open-element-styles.ts';
import { frameworkError } from '@openelement/protocol/errors';
import { convertFromAttribute, convertToAttribute } from '../../core/property-conversion.ts';
import { createTrackedProps } from '../runtime/props.ts';
import { GENERATED_PROP_SEED } from './runtime-only-host-attributes.ts';
import {
  coercePropertyWrite,
  isPrimitivePropertyType,
  materialiseDefault,
  normalizeDescriptor,
} from './descriptor.ts';
import type {
  GeneratedElementDescriptor,
  NormalizedDescriptor,
  NormalizedProperty,
} from './descriptor.ts';
import { isJsonPropertySeedRow, PROP_SEED_MISMATCH } from './shell-prop-seed.ts';
import {
  PRE_UPGRADE_PROPERTY_LOCKED,
  stateOf,
  writeValue,
  rememberPropSeedOverride,
  restatesDefault,
} from './shell-state.ts';
import type {
  ElementState,
  GeneratedElementFeatures,
  GeneratedElementPropertyFeature,
} from './shell-state.ts';
import { ensureElementInternals, NO_LIVE_SCOPE_SIGNAL } from './shell-channels.ts';
import { lightSsrProducer } from './shell-light-ssr.ts';

// Router defines this only in its production document client build; SSR, tests,
// and dev keep the light-root `__ssr` producer wired.
declare const OE_DOCUMENT_CLIENT_BUILD: boolean | undefined;

export interface PropertyRuntime {
  readonly normalize: (descriptor: GeneratedElementDescriptor) => NormalizedDescriptor;
  readonly initialize: (
    descriptor: NormalizedDescriptor,
    initial: Record<string, unknown>,
  ) => Set<string> | null;
  readonly reconcile: (element: HTMLElement, state: ElementState) => void;
  readonly applySeed: (element: HTMLElement, state: ElementState) => void;
  readonly applyAttribute: (
    element: HTMLElement,
    state: ElementState,
    name: string,
    value: string | null,
  ) => void;
  readonly install: (prototype: HTMLElement, properties: readonly NormalizedProperty[]) => void;
  readonly writeFormValue: (
    element: HTMLElement,
    state: ElementState,
    property: NormalizedProperty,
    next: string,
  ) => void;
  readonly lightSsr: (
    ...args: Parameters<typeof lightSsrProducer>
  ) => ReturnType<typeof lightSsrProducer> | undefined;
}

export function createState(
  descriptor: NormalizedDescriptor,
  features: GeneratedElementFeatures,
  properties: PropertyRuntime | undefined,
): ElementState {
  const initial: Record<string, unknown> = Object.create(null);
  const propSeedOverrides = properties?.initialize(descriptor, initial) ?? null;
  const tracked = createTrackedProps(initial, { independentFields: true });
  return {
    descriptor,
    tracked,
    props: tracked.props,
    propsChanged: tracked.version,
    instance: null,
    connection: null,
    projection: null,
    ownedNodes: null,
    renderedProps: null,
    bindings: null,
    root: null,
    rootKind: null,
    rootCreatedByShell: false,
    styleScope: new CompiledStyleScope(),
    internalsRecord: { internals: null },
    form: null,
    regionState: 'unobserved',
    connecting: false,
    reflecting: false,
    ownPropertiesReconciled: false,
    propSeedOverrides,
    propertyChangeCallbacks: [],
    errorHandlers: [],
    errorReporter: null,
    context: null,
    features,
  };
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

export function setProperty(
  element: HTMLElement,
  state: ElementState,
  property: NormalizedProperty,
  next: unknown,
  reflect: boolean,
): void {
  if (!writeValue(state, property, next)) return;
  if (reflect && property.reflect) reflectProperty(element, state, property, next);
  state.form?.syncProperty(property);
  notifyPropertyChange(element, state, property.name);
  // `16b-CTX`: a declared-row commit is this runtime's ONE provider-change
  // event. The providers re-read their value thunks and republish only what
  // actually changed, so a subscribed consumer observes the new value exactly
  // once and an unchanged write notifies nobody. No author `computed` and no
  // extra subscription channel is introduced.
  state.context?.scope.refreshProviders();
}

/**
 * Run the element-lifetime change listeners for one DECLARED property after its
 * value (and its reflection) is committed. The env is built here, exactly like
 * the lifecycle env: the owning element, the instance-lifetime signal and the
 * changed row. Every listener runs; the first error surfaces after the last one
 * (the existing first-error rule), and the value write itself is never rolled
 * back by a listener.
 */
function notifyPropertyChange(element: HTMLElement, state: ElementState, name: string): void {
  const listeners = state.propertyChangeCallbacks;
  if (listeners.length === 0) return;
  const signal = state.instance?.signal ?? NO_LIVE_SCOPE_SIGNAL;
  // `states` is a getter so the one-shot ElementInternals record is attached
  // only for a component that actually reads it.
  const event = {
    host: element,
    signal,
    name,
    value: state.tracked.read(name),
    get states(): CustomStateSet {
      return ensureElementInternals(element, state).states;
    },
  };
  let firstError: unknown;
  let failed = false;
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch (error) {
      if (!failed) {
        firstError = error;
        failed = true;
      }
    }
  }
  if (failed) throw firstError;
}

/**
 * Reconcile properties assigned before custom-element upgrade. A real own
 * data value takes precedence over the replayed attribute. Nullish values and
 * values that restate a primitive attribute-backed default are ignored.
 *
 * Validate all own descriptors before deleting or reflecting anything.
 * The snapshot avoids reading getters and a non-configurable property fails
 * without a partial reconciliation. Record completion after applying writes.
 */
function reconcilePreUpgradeProperties(element: HTMLElement, state: ElementState): void {
  if (state.ownPropertiesReconciled) return;
  const record = element as unknown as Record<string, unknown>;
  const pending: Array<{ property: NormalizedProperty; value: unknown }> = [];

  // Validation pass: snapshot and check the whole declared own-descriptor set
  // without touching the element. `descriptor.value` does not run a getter, and
  // skipping accessor descriptors preserves the old "data properties only"
  // contract instead of inventing extra property reads.
  for (const property of state.descriptor.properties) {
    if (!Object.prototype.hasOwnProperty.call(element, property.name)) continue;
    const descriptor = Object.getOwnPropertyDescriptor(element, property.name);
    if (descriptor === undefined || !('value' in descriptor)) continue;
    if (descriptor.configurable === false) {
      throw frameworkError(
        PRE_UPGRADE_PROPERTY_LOCKED,
        `[generated-element] pre-upgrade own property "${property.name}" is non-configurable; ` +
          'the shell cannot reconcile it with the generated accessor.',
        { phase: 'csr' },
      );
    }
    pending.push({ property, value: descriptor.value });
  }

  // Application pass: every descriptor validated, so a rejection above cannot
  // have produced a partial reconciliation.
  for (const { property, value } of pending) {
    delete record[property.name];
    if (value === null || value === undefined) continue;
    if (!isJsonPropertySeedRow(property) && restatesDefault(property, value)) continue;
    const next = coercePropertyWrite(property, value);
    rememberPropSeedOverride(state, property);
    setProperty(element, state, property, next, true);
  }

  // Completion is recorded last: a failed connect retries the whole check
  // instead of skipping it on the next connect.
  state.ownPropertiesReconciled = true;
}

/**
 * Restore the producer's JSON property seed before component setup. The
 * shell consumes and removes the attribute and claim excludes it from static
 * validation. Missing seeds keep defaults. Malformed payloads or rows without
 * a JSON wire fail with the coded seed mismatch.
 */
function applyGeneratedPropSeed(element: HTMLElement, state: ElementState): void {
  const overrides = state.propSeedOverrides;
  if (overrides === null) return;
  const raw = element.getAttribute(GENERATED_PROP_SEED);
  if (raw === null) return;
  const where = `[${GENERATED_PROP_SEED}]`;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw frameworkError(
      PROP_SEED_MISMATCH,
      `[generated-element] ${where} the prop seed is not valid JSON`,
      {
        phase: 'csr',
      },
    );
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw frameworkError(
      PROP_SEED_MISMATCH,
      `[generated-element] ${where} the prop seed must be a JSON object`,
      { phase: 'csr' },
    );
  }
  const byName = new Map(state.descriptor.properties.map((property) => [property.name, property]));
  const writes: Array<readonly [NormalizedProperty, unknown]> = [];
  for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
    const property = byName.get(name);
    if (property === undefined || !isJsonPropertySeedRow(property)) {
      throw frameworkError(
        PROP_SEED_MISMATCH,
        `[generated-element] ${where} the prop seed names "${name}", which is not a ` +
          'JSON-seedable declared row',
        { phase: 'csr' },
      );
    }
    // The SAME canonical write guard a property assignment goes through, so a
    // primitive row lands as its declared type (and an `array`/`object` row
    // keeps the shell's shape refusal). The one difference from a client write
    // is the channel: this write happens before setup and does not reflect
    // (these rows have no attribute to reflect to).
    const next = coercePropertyWrite(property, value);
    if (!overrides.has(name)) writes.push([property, next]);
  }
  for (const [property, value] of writes) writeValue(state, property, value);
  // The seed is consumed once: leaving it would make a later re-claim re-apply a
  // stale value over a user's write.
  element.removeAttribute(GENERATED_PROP_SEED);
}

/**
 * The reflect-removal contract: after an attribute is removed the property is
 * back at its declared default, but the attribute mirror is not. Restore it
 * from the CURRENT value (not from the removal's `setProperty` result, whose
 * `Object.is` short-circuit may skip reflection entirely). A `null`
 * serialization means "attribute absent", which is already the removed state.
 */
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

function initializeDeclaredProperties(
  descriptor: NormalizedDescriptor,
  initial: Record<string, unknown>,
): Set<string> | null {
  for (const property of descriptor.properties) {
    initial[property.name] = materialiseDefault(property);
  }
  return descriptor.properties.some(isJsonPropertySeedRow) ? new Set() : null;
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
        const next = coercePropertyWrite(property, value);
        rememberPropSeedOverride(state, property);
        setProperty(this, state, property, next, true);
      },
    });
  }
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

function writeDeclaredFormValue(
  element: HTMLElement,
  state: ElementState,
  property: NormalizedProperty,
  next: string,
): void {
  setProperty(element, state, property, next, false);
  reflectProperty(element, state, property, next);
}

const propertyRuntime: PropertyRuntime = {
  normalize: normalizeDescriptor,
  initialize: initializeDeclaredProperties,
  reconcile: reconcilePreUpgradeProperties,
  applySeed: applyGeneratedPropSeed,
  applyAttribute: applyDeclaredAttribute,
  install: installDeclaredAccessors,
  writeFormValue: writeDeclaredFormValue,
  lightSsr: (descriptor, producer) =>
    typeof OE_DOCUMENT_CLIENT_BUILD !== 'undefined' && OE_DOCUMENT_CLIENT_BUILD === true
      ? undefined
      : lightSsrProducer(descriptor, producer),
};

/** Runtime feature token for generated elements with declared properties. */
export const generatedElementProperties: GeneratedElementPropertyFeature =
  propertyRuntime as PropertyRuntime & GeneratedElementPropertyFeature;

export { propertyRuntime };

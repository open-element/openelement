/** Focused unit coverage for generated form validity, anchors and invalid state gating. */
import { describe, expect, test } from 'vitest';
import { GeneratedElementForm } from '../src/internal/compiled/generated-element/form.ts';
import type {
  FormMapping,
  NormalizedProperty,
} from '../src/internal/compiled/generated-element/descriptor-contract.ts';

const valueRow: NormalizedProperty = {
  name: 'value',
  attribute: 'value',
  type: 'string',
  reflect: false,
  defaultValue: '',
};
const requiredRow: NormalizedProperty = {
  name: 'required',
  attribute: 'required',
  type: 'boolean',
  reflect: false,
  defaultValue: false,
};
const typeRow: NormalizedProperty = {
  name: 'type',
  attribute: 'type',
  type: 'string',
  reflect: false,
  defaultValue: '',
};

interface ValidityCall {
  readonly flags: { readonly valueMissing: boolean; readonly typeMismatch: boolean };
  readonly message: string | undefined;
  readonly anchor: HTMLElement | undefined;
}

function createEventTarget() {
  const listeners = new Map<string, Array<() => void>>();
  return {
    listeners,
    addEventListener(type: string, listener: () => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    dispatch(type: string) {
      for (const listener of [...(listeners.get(type) ?? [])]) listener();
    },
  };
}

function createHarness(options: {
  readonly mapping: FormMapping;
  readonly properties: Record<string, unknown>;
  readonly root?: { querySelector(selector: string): Element | null } | null;
  readonly element?: Record<string, unknown>;
  readonly createInput?: () => Record<string, unknown>;
}) {
  const calls: ValidityCall[] = [];
  const states = new Set<string>();
  const formTarget = createEventTarget();
  const internals = {
    states,
    form: formTarget,
    setFormValue() {},
    setValidity(
      flags: { valueMissing: boolean; typeMismatch: boolean },
      message?: string,
      anchor?: HTMLElement,
    ) {
      calls.push({ flags, message, anchor });
    },
  };
  const host = {
    getInternals: () => internals as unknown as ElementInternals,
    getValidationRoot: () => (options.root ?? null) as unknown as ShadowRoot | HTMLElement | null,
    readProperty: (name: string) => options.properties[name],
    writeValue: (value: string) => {
      options.properties.value = value;
    },
  };
  const element = {
    ...createEventTarget(),
    ...(options.createInput === undefined
      ? {}
      : { ownerDocument: { createElement: () => options.createInput!() } }),
    ...options.element,
  };
  const form = new GeneratedElementForm(element as unknown as HTMLElement, options.mapping, host);
  return { form, element, formTarget, internals, calls, states, properties: options.properties };
}

describe('GeneratedElementForm validity and a11y state', () => {
  test('required uses the detached input platform message with a fallback', () => {
    const detached = {
      type: '',
      required: false,
      value: '',
      validationMessage: 'Veuillez renseigner ce champ.',
      validity: { valueMissing: true, typeMismatch: false },
    };
    const localized = createHarness({
      mapping: { value: valueRow, required: requiredRow },
      properties: { value: '', required: true },
      createInput: () => detached,
    });
    localized.form.attach();
    localized.form.syncAll();
    expect(detached.required).toBe(true);
    expect(detached.value).toBe('');
    expect(localized.calls.at(-1)).toMatchObject({
      flags: { valueMissing: true, typeMismatch: false },
      message: 'Veuillez renseigner ce champ.',
    });

    const fallback = createHarness({
      mapping: { value: valueRow, required: requiredRow },
      properties: { value: '', required: true },
      createInput: () => ({
        validationMessage: '',
        validity: { valueMissing: true, typeMismatch: false },
      }),
    });
    fallback.form.attach();
    fallback.form.syncAll();
    expect(fallback.calls.at(-1)?.message).toBe('Please fill out this field.');
  });

  test('the platform message probe is unavailable on a minimal fake element', () => {
    const state = createHarness({
      mapping: { value: valueRow, required: requiredRow },
      properties: { value: '', required: true },
      element: { ownerDocument: undefined },
    });
    state.form.attach();
    state.form.syncAll();
    expect(state.calls.at(-1)?.message).toBe('Please fill out this field.');
  });

  test('an invalid value passes the inner validation control as the setValidity anchor', () => {
    const control = { id: 'inner' };
    const selectors: string[] = [];
    const root = {
      querySelector(selector: string) {
        selectors.push(selector);
        return selector.includes('data-form-validation="email"') ? null : control;
      },
    };
    const invalid = createHarness({
      mapping: { value: valueRow, required: requiredRow },
      properties: { value: '', required: true },
      root,
    });
    invalid.form.attach();
    invalid.form.syncAll();
    expect(invalid.calls.at(-1)).toMatchObject({
      flags: { valueMissing: true, typeMismatch: false },
      anchor: control,
    });
    expect(selectors).toContain('input,select,textarea');

    const validRoot = { querySelector: () => control };
    const valid = createHarness({
      mapping: { value: valueRow, required: requiredRow },
      properties: { value: 'ok', required: true },
      root: validRoot,
    });
    valid.form.attach();
    valid.form.syncAll();
    expect(valid.calls.at(-1)).toMatchObject({
      flags: { valueMissing: false, typeMismatch: false },
      anchor: undefined,
    });
  });

  test('email validation keeps its grammar and anchors on the visible email control', () => {
    const emailControl = { id: 'email' };
    const detached = {
      type: '',
      required: false,
      value: '',
      validationMessage: 'Invalid email address',
      validity: { valueMissing: false, typeMismatch: true },
    };
    const state = createHarness({
      mapping: { value: valueRow, type: typeRow },
      properties: { value: 'not-an-email', type: 'email' },
      root: {
        querySelector: (selector) =>
          selector.includes('data-form-validation="email"') ? emailControl : null,
      },
      createInput: () => detached,
    });
    state.form.attach();
    state.form.syncAll();
    expect(detached.type).toBe('email');
    expect(detached.required).toBe(false);
    expect(detached.value).toBe('not-an-email');
    expect(state.calls.at(-1)).toEqual({
      flags: { valueMissing: false, typeMismatch: true },
      message: 'Invalid email address',
      anchor: emailControl,
    });
  });

  test('invalid state stays off on connect and starts after interaction or invalid events', () => {
    const initial = createHarness({
      mapping: { value: valueRow, required: requiredRow },
      properties: { value: '', required: true },
    });
    initial.form.attach();
    initial.form.syncAll();
    expect(initial.calls.at(-1)?.flags.valueMissing).toBe(true);
    expect(initial.states.has('invalid')).toBe(false);
    expect(initial.element.listeners.get('input')?.length).toBe(1);
    expect(initial.element.listeners.get('invalid')?.length).toBe(1);

    initial.element.dispatch('input');
    expect(initial.states.has('invalid')).toBe(true);
    initial.properties.value = 'ok';
    initial.form.syncProperty(valueRow);
    expect(initial.states.has('invalid')).toBe(false);
    initial.properties.value = '';
    initial.form.syncProperty(valueRow);
    expect(initial.states.has('invalid')).toBe(true);

    const viaInvalid = createHarness({
      mapping: { value: valueRow, required: requiredRow },
      properties: { value: '', required: true },
    });
    viaInvalid.form.attach();
    viaInvalid.form.syncAll();
    expect(viaInvalid.states.has('invalid')).toBe(false);
    viaInvalid.element.dispatch('invalid');
    expect(viaInvalid.states.has('invalid')).toBe(true);
  });
});

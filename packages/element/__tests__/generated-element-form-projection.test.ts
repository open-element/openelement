/** Focused unit coverage for the generated form's disabled-control projection. */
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
const disabledRow: NormalizedProperty = {
  name: 'disabled',
  attribute: 'disabled',
  type: 'boolean',
  reflect: true,
  defaultValue: false,
};
const variantRow: NormalizedProperty = {
  name: 'variant',
  attribute: 'variant',
  type: 'string',
  reflect: false,
  defaultValue: 'a',
};

const mapping: FormMapping = { value: valueRow, disabled: disabledRow };

interface FakeInternals {
  readonly states: Set<string>;
  setValidity(flags: Record<string, boolean>, message?: string): void;
  setFormValue(value: unknown, state?: unknown): void;
}

interface FakeControl {
  disabled?: boolean;
  readonly attributes: Map<string, string>;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

function createInternals(): FakeInternals {
  return {
    states: new Set<string>(),
    setValidity() {},
    setFormValue() {},
  };
}

function createButton(): FakeControl {
  return {
    disabled: false,
    attributes: new Map(),
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    },
    setAttribute(name, value) {
      this.attributes.set(name, value);
    },
    removeAttribute(name) {
      this.attributes.delete(name);
    },
  };
}

function createAnchor(href: string): FakeControl {
  const anchor: FakeControl = {
    attributes: new Map([['href', href]]),
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    },
    setAttribute(name, value) {
      this.attributes.set(name, value);
    },
    removeAttribute(name) {
      this.attributes.delete(name);
    },
  };
  return anchor;
}

function createForm(initial: Record<string, unknown>) {
  const internals = createInternals();
  const properties = new Map(Object.entries(initial));
  let control: FakeControl = createButton();
  const root = {
    querySelector: () => control as unknown as Element,
  };
  const host = {
    getInternals: () => internals as unknown as ElementInternals,
    getValidationRoot: () => root as unknown as ShadowRoot,
    readProperty: (name: string) => properties.get(name),
    writeValue: (value: string) => {
      properties.set('value', value);
    },
  };
  const form = new GeneratedElementForm({} as HTMLElement, mapping, host);
  form.attach();
  return {
    form,
    properties,
    internals,
    replaceControl: (next: FakeControl) => {
      control = next;
    },
    current: () => control,
  };
}

describe('GeneratedElementForm disabled projection', () => {
  test('an authored disabled row re-applies after a declared-property write replaces the control', () => {
    const state = createForm({ value: 'draft', disabled: true, variant: 'a' });
    state.form.syncAll();
    expect(state.current().disabled).toBe(true);

    state.replaceControl(createButton());
    expect(state.current().disabled).toBe(false);

    // Any declared row can trigger a projection refresh (e.g. a variant/type
    // branch); the replacement control must pick up the existing author lock.
    state.form.syncProperty(variantRow);
    expect(state.current().disabled).toBe(true);
  });

  test('a fieldset-disabled value shape re-applies after a declared-property write replaces the control', () => {
    const state = createForm({ value: 'draft', disabled: false, variant: 'a' });
    state.form.syncAll();
    state.form.setDisabled(true);
    expect(state.current().disabled).toBe(true);

    state.replaceControl(createButton());
    expect(state.current().disabled).toBe(false);

    state.form.syncProperty(variantRow);
    expect(state.current().disabled).toBe(true);
  });

  test('a disabled anchor re-projects a replaced link and restores the newly rendered href', () => {
    const state = createForm({ value: '', disabled: true, variant: 'a' });
    state.replaceControl(createAnchor('https://example.com/old'));
    state.form.syncAll();
    expect(state.current().getAttribute('href')).toBeNull();
    expect(state.current().getAttribute('aria-disabled')).toBe('true');

    state.replaceControl(createAnchor('https://example.com/new'));
    state.form.syncProperty(variantRow);
    expect(state.current().getAttribute('href')).toBeNull();
    expect(state.current().getAttribute('aria-disabled')).toBe('true');

    state.properties.set('disabled', false);
    state.form.syncProperty(disabledRow);
    expect(state.current().getAttribute('href')).toBe('https://example.com/new');
    expect(state.current().getAttribute('aria-disabled')).toBeNull();
  });

  test('revalidateAfterProjection applies the authored disabled row as well as the fieldset state', () => {
    const state = createForm({ value: '', disabled: true });
    state.form.revalidateAfterProjection();
    expect(state.current().disabled).toBe(true);

    const fieldsetState = createForm({ value: '', disabled: false });
    fieldsetState.form.setDisabled(true);
    fieldsetState.replaceControl(createButton());
    fieldsetState.form.revalidateAfterProjection();
    expect(fieldsetState.current().disabled).toBe(true);
  });
});

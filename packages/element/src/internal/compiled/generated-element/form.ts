/**
 * Runtime for generated elements whose descriptors opt into native form
 * association. The shell supplies its existing internals and property channels.
 */
import { ElementFormController } from '../../../open-element-form.ts';
import { assertSafeUrlAttribute } from '../runtime/values.ts';
import { RUNTIME_MESSAGES_ENABLED as verbose } from '@openelement/protocol/errors';
import { descriptorError } from './descriptor-contract.ts';
import type {
  FormMapping,
  GeneratedElementDescriptor,
  NormalizedProperty,
} from './descriptor-contract.ts';
import type { GeneratedElementFeatureHooks } from './feature-hooks.ts';
import { stateOf } from './shell-state.ts';

function normalizeGeneratedForm(
  descriptor: GeneratedElementDescriptor,
  properties: readonly NormalizedProperty[],
): FormMapping | null {
  const formAssociated = descriptor.formAssociated;
  if (formAssociated !== undefined && typeof formAssociated !== 'boolean') {
    descriptorError(verbose && 'formAssociated must be a boolean when present');
  }
  for (const property of properties) {
    if (/^form(?:Associated|Reset|StateRestore|Disabled)Callback$/.test(property.name)) {
      descriptorError(
        verbose && `property name "${property.name}" collides with the element lifecycle surface`,
      );
    }
  }
  if (!formAssociated) return null;
  const find = (name: string) => properties.find((property) => property.name === name);
  const value = find('value');
  const required = find('required');
  const disabled = find('disabled');
  const type = find('type');
  if (
    (required && required.type !== 'boolean') ||
    (disabled && disabled.type !== 'boolean') ||
    (!value
      ? required
      : value.type !== 'string' || (disabled?.reflect && disabled.attribute !== 'disabled'))
  ) {
    descriptorError(
      verbose &&
        (required && required.type !== 'boolean'
          ? `the optional form property "required" must be boolean, got ${required.type}`
          : disabled && disabled.type !== 'boolean'
            ? `the optional form property "disabled" must be boolean, got ${disabled.type}`
            : !value
              ? 'the optional form property "required" mirrors valueMissing on the declared form value; ' +
                'a form-associated descriptor without a "value" property publishes no form value'
              : value.type !== 'string'
                ? `the form value property "value" must be a string, got ${value.type}`
                : 'the form property "disabled" can only reflect to the native disabled attribute'),
    );
  }
  return {
    value: value ?? null,
    ...(required ? { required } : {}),
    ...(disabled ? { disabled } : {}),
    ...(type?.type === 'string' && value ? { type } : {}),
  };
}

function installGeneratedFormClass(
  constructor: { prototype: HTMLElement },
  mapping: FormMapping | null,
): void {
  if (mapping === null) return;
  Object.defineProperty(constructor, 'formAssociated', { configurable: true, value: true });
  Object.defineProperties(constructor.prototype, {
    formAssociatedCallback: {
      configurable: true,
      writable: true,
      value: function formAssociatedCallback(_form: HTMLFormElement | null): void {},
    },
    formResetCallback: {
      configurable: true,
      writable: true,
      value: function formResetCallback(this: HTMLElement): void {
        stateOf(this).form?.reset();
      },
    },
    formStateRestoreCallback: {
      configurable: true,
      writable: true,
      value: function formStateRestoreCallback(
        this: HTMLElement,
        restored: File | string | FormData | null,
        _mode: string,
      ): void {
        stateOf(this).form?.restore(restored);
      },
    },
    formDisabledCallback: {
      configurable: true,
      writable: true,
      value: function formDisabledCallback(this: HTMLElement, disabled: boolean): void {
        stateOf(this).form?.setDisabled(disabled);
      },
    },
  });
}

interface FormHost {
  getInternals(): ElementInternals;
  getValidationRoot(): HTMLElement | ShadowRoot | null;
  readProperty(name: string): unknown;
  writeValue(value: string): void;
}

export class GeneratedElementForm {
  readonly #controller = new ElementFormController();
  #effectiveDisabled = false;
  #disabledLink: { control: HTMLAnchorElement; href: string } | null = null;
  #validator?: HTMLInputElement;
  #touched = false;
  readonly #element: HTMLElement;
  readonly #mapping: FormMapping;
  readonly #host: FormHost;

  constructor(element: HTMLElement, mapping: FormMapping, host: FormHost) {
    this.#element = element;
    this.#mapping = mapping;
    this.#host = host;
    const touch = (): void => {
      this.#touched = true;
      this.#syncValidity();
    };
    element.addEventListener?.('input', touch);
    element.addEventListener?.('invalid', touch);
  }

  attach(): void {
    this.#controller.attachWith(this.#host.getInternals);
  }

  #value(): string {
    const row = this.#mapping.value;
    const value = row ? this.#host.readProperty(row.name) : undefined;
    return typeof value === 'string' ? value : '';
  }

  #syncValidity(): void {
    // The button shape leaves form.checkValidity() at the platform default.
    if (!this.#mapping.value) return;
    const internals = this.#controller.internals;
    if (!internals) return;
    const { required: requiredRow, type: typeRow } = this.#mapping;
    const value = this.#value();
    const required = requiredRow ? this.#host.readProperty(requiredRow.name) === true : false;
    const type = typeRow ? this.#host.readProperty(typeRow.name) : '';
    let valueMissing = required && value === '';
    let typeMismatch = false;
    let message = valueMissing ? 'Please fill out this field.' : '';
    const root = this.#host.getValidationRoot();
    const emailControl =
      typeof type === 'string' && type.toLowerCase() === 'email'
        ? root?.querySelector<HTMLElement>('input[data-form-validation="email"]')
        : null;
    if (emailControl || valueMissing) {
      const input = (this.#validator ??= this.#element.ownerDocument?.createElement?.('input'));
      if (input && emailControl) {
        // Use the platform's email grammar, sanitization, and localized message.
        // This control stays outside the rendered tree and the outer form.
        input.type = 'email';
        input.required = required;
        input.value = value;
        valueMissing = input.validity.valueMissing;
        typeMismatch = input.validity.typeMismatch;
        message = input.validationMessage || message;
      }
      if (input && valueMissing) {
        // Use the platform's localized required message from a detached input.
        input.required = true;
        input.value = '';
        message = input.validationMessage || message;
      }
    }
    const invalid = valueMissing || typeMismatch;
    internals.setValidity(
      { valueMissing, typeMismatch },
      message,
      invalid
        ? (emailControl ?? root?.querySelector<HTMLElement>('input,select,textarea') ?? undefined)
        : undefined,
    );
    internals.states?.[invalid && this.#touched ? 'add' : 'delete']('invalid');
  }

  #syncControlDisabled(disabled: boolean): void {
    if (!this.#mapping.disabled) return;
    const control = this.#host
      .getValidationRoot()
      ?.querySelector<HTMLInputElement | HTMLButtonElement | HTMLAnchorElement>(
        ':is(input,button,a)[data-form-disabled]',
      );
    if (!control || 'disabled' in control) {
      this.#disabledLink = null;
      if (control) control.disabled = disabled;
      return;
    }
    // Keep the URL already rendered by the checked attribute sink. An
    // anchor has no disabled property and tabindex alone still allows focus.
    const href = control.getAttribute('href');
    if (disabled) {
      if (href !== null) {
        this.#disabledLink = { control, href };
        control.removeAttribute('href');
      }
      control.setAttribute('aria-disabled', 'true');
    } else {
      const saved = this.#disabledLink;
      if (href === null && saved?.control === control) {
        assertSafeUrlAttribute('href', saved.href);
        control.setAttribute('href', saved.href);
      }
      this.#disabledLink = null;
      control.removeAttribute('aria-disabled');
    }
  }

  #effectiveDisabledState(): boolean {
    const { disabled } = this.#mapping;
    const authorDisabled = disabled ? this.#host.readProperty(disabled.name) === true : false;
    return authorDisabled || this.#effectiveDisabled;
  }

  #syncStates(): void {
    const states = this.#controller.internals?.states;
    const effective = this.#effectiveDisabledState();
    this.#syncControlDisabled(effective);
    if (!states) return;
    states[effective ? 'delete' : 'add']('enabled');
    states[effective ? 'add' : 'delete']('disabled');
  }

  #syncValue(): void {
    // The button shape contributes no FormData entry.
    if (this.#mapping.value) this.#controller.setFormValue(this.#value());
    this.#syncValidity();
  }

  syncAll(): void {
    this.#syncValue();
    this.#syncStates();
  }

  syncProperty(property: NormalizedProperty): void {
    if (!this.#controller.internals) return;
    const { value, required, type, disabled } = this.#mapping;
    if (property === disabled) {
      this.#syncStates();
      return;
    }
    if (property === value) this.#syncValue();
    else if (property === required || property === type) this.#syncValidity();
    // Any declared-property write can refresh the projection and replace the
    // marked control (for example a branch on href, type or a variant). Apply
    // the effective disabled state to whichever control now exists; both an
    // authored disabled row and a fieldset lock must survive the replacement.
    this.#syncControlDisabled(this.#effectiveDisabledState());
  }

  revalidateAfterProjection(firstClaim = false): void {
    // Claim can preserve an edit made before upgrade without firing an input
    // event. Publish that draft before any queued submission is replayed.
    if (firstClaim && this.#mapping.value) {
      const input = this.#host
        .getValidationRoot()
        ?.querySelector<HTMLInputElement>('input[data-form-value]');
      if (input && input.defaultValue === this.#value() && input.value !== input.defaultValue) {
        this.#host.writeValue(input.value);
      }
    }
    this.#syncControlDisabled(this.#effectiveDisabledState());
    if (this.#mapping.type) this.#syncValidity();
  }

  reset(): void {
    this.attach();
    const { value } = this.#mapping;
    if (value) {
      this.#host.writeValue(String(value.defaultValue));
      this.syncAll();
    }
  }

  restore(restored: File | string | FormData | null): void {
    this.attach();
    if (typeof restored !== 'string') return;
    this.#host.writeValue(restored);
    this.syncAll();
  }

  setDisabled(disabled: boolean): void {
    this.attach();
    if (this.#effectiveDisabled === disabled) return;
    this.#effectiveDisabled = disabled;
    this.#syncStates();
  }
}

const formHooks = GeneratedElementForm as unknown as GeneratedElementFeatureHooks;
formHooks.normalizeForm = normalizeGeneratedForm;
formHooks.installClass = installGeneratedFormClass;

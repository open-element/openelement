/**
 * Runtime for generated elements whose descriptors opt into native form
 * association. The shell supplies its existing internals and property channels.
 */
import { ElementFormController } from '../../../open-element-form.ts';
import { assertSafeUrlAttribute } from '../runtime/values.ts';
import type { FormMapping, NormalizedProperty } from './descriptor.ts';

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
  #emailValidator?: HTMLInputElement;
  readonly #element: HTMLElement;
  readonly #mapping: FormMapping;
  readonly #host: FormHost;

  constructor(element: HTMLElement, mapping: FormMapping, host: FormHost) {
    this.#element = element;
    this.#mapping = mapping;
    this.#host = host;
  }

  attach(): void {
    this.#controller.attachWith(this.#host.getInternals);
  }

  #value(): string {
    const row = this.#mapping.value;
    const value = row === null ? undefined : this.#host.readProperty(row.name);
    return typeof value === 'string' ? value : '';
  }

  #syncValidity(): void {
    // The button shape leaves form.checkValidity() at the platform default.
    if (this.#mapping.value === null) return;
    const internals = this.#controller.internals;
    if (internals === undefined) return;
    const { required: requiredRow, type: typeRow } = this.#mapping;
    const value = this.#value();
    const required =
      requiredRow !== undefined && this.#host.readProperty(requiredRow.name) === true;
    const type = typeRow === undefined ? '' : this.#host.readProperty(typeRow.name);
    let valueMissing = required && value === '';
    let typeMismatch = false;
    let message = valueMissing ? 'Please fill out this field.' : '';
    if (
      typeof type === 'string' &&
      type.toLowerCase() === 'email' &&
      this.#host.getValidationRoot()?.querySelector('input[data-form-validation="email"]')
    ) {
      // Use the platform's email grammar, sanitization, and localized message.
      // This control stays outside the rendered tree and the outer form.
      const input = (this.#emailValidator ??= this.#element.ownerDocument.createElement('input'));
      input.type = 'email';
      input.required = required;
      input.value = value;
      valueMissing = input.validity.valueMissing;
      typeMismatch = input.validity.typeMismatch;
      message = input.validationMessage;
    }
    internals.setValidity({ valueMissing, typeMismatch }, message);
    if (valueMissing || typeMismatch) internals.states?.add('invalid');
    else internals.states?.delete('invalid');
  }

  #syncControlDisabled(disabled: boolean): void {
    if (this.#mapping.disabled === undefined) return;
    const control = this.#host
      .getValidationRoot()
      ?.querySelector<HTMLInputElement | HTMLButtonElement | HTMLAnchorElement>(
        'input[data-form-disabled],button[data-form-disabled],a[data-form-disabled]',
      );
    if (!control || 'disabled' in control) {
      this.#disabledLink = null;
      if (control && control.disabled !== disabled) control.disabled = disabled;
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
    const authorDisabled =
      disabled !== undefined && this.#host.readProperty(disabled.name) === true;
    return authorDisabled || this.#effectiveDisabled;
  }

  #syncStates(): void {
    const states = this.#controller.internals?.states;
    const effective = this.#effectiveDisabledState();
    this.#syncControlDisabled(effective);
    if (states === undefined) return;
    if (effective) {
      states.delete('enabled');
      states.add('disabled');
    } else {
      states.delete('disabled');
      states.add('enabled');
    }
  }

  #syncValue(): void {
    // The button shape contributes no FormData entry.
    if (this.#mapping.value !== null) this.#controller.setFormValue(this.#value());
    this.#syncValidity();
  }

  syncAll(): void {
    this.#syncValue();
    this.#syncStates();
  }

  syncProperty(property: NormalizedProperty): void {
    if (this.#controller.internals === undefined) return;
    const { value, required, type, disabled } = this.#mapping;
    if (property.name === disabled?.name) {
      this.#syncStates();
      return;
    }
    if (property.name === value?.name) this.#syncValue();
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
    if (firstClaim && this.#mapping.value !== null) {
      const input = this.#host
        .getValidationRoot()
        ?.querySelector<HTMLInputElement>('input[data-form-value]');
      if (input && input.defaultValue === this.#value() && input.value !== input.defaultValue) {
        this.#host.writeValue(input.value);
      }
    }
    this.#syncControlDisabled(this.#effectiveDisabledState());
    if (this.#mapping.type !== undefined) this.#syncValidity();
  }

  reset(): void {
    this.attach();
    const { value } = this.#mapping;
    if (value === null) return;
    this.#host.writeValue(String(value.defaultValue));
    this.syncAll();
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

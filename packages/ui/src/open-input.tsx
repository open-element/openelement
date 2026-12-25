/**
 * @openelement/ui - open-input
 *
 * Form-associated text input with a label, an inline error slot, and native
 * constraint validation (required and email constraints through the shell's
 * M09-2d form mapping).
 *
 * Experimental (owner ruling C1, #1468): internal implementation may change or
 * be removed before 1.0; the declared `::part` names follow the
 * CUSTOMIZATION.md contract (`::part` names never shrink).
 *
 * Generated authoring. The declared rows drive the compiled sinks; the derived
 * visibility/ARIA surface is authored as inline JSX expressions (the generated
 * lane has no authoring `computed`), and the FORM CONTRACT (setFormValue,
 * validity, reset/restore, fieldset states) is the SHELL's mapping.
 *
 * The input value binding projects the initial property on mount and uses
 * the compiler's input adoption path on claim. Static IDs are local to each
 * shadow root and remain part of the verified attribute seed.
 *
 * @csspart wrapper -The outer input-wrapper div
 * @csspart label -The label element
 * @csspart control -The input element
 * @csspart error -The error message small element
 *
 * Usage:
 * ```html
 * <open-input placeholder="Enter text"></open-input>
 * <open-input type="email" label="Email"></open-input>
 * <form>
 *   <open-input name="username" label="Username"></open-input>
 *   <button type="submit">Submit</button>
 * </form>
 * ```
 *
 * @status experimental
 */
import type { JSX } from '@openelement/element/jsx-runtime';

import { defineComponentConfig } from './component-config.ts';

type InputHost = HTMLElement & { value: string };

/**
 * Platform facts for the generated element: shadow root with delegated focus,
 * form association (value publication, required and email validity, reset/restore and
 * the fieldset-effective disabled state are the SHELL's mapping), the authored
 * stylesheet, and the eight declared property rows. FormData reads name from the host attribute.
 * Authored disabled
 * changes reflect for native validation and form submission. The fieldset
 * callback updates only the effective state.
 */
export const openElement: {
  root: 'shadow';
  delegatesFocus: true;
  formAssociated: true;
  styles: string[];
  properties: {
    type: { default: string };
    placeholder: { default: string };
    label: { default: string };
    name: { default: string; reflect: true };
    value: { default: string };
    disabled: { default: false; reflect: true };
    required: { default: false };
    autocomplete: { default: string };
    error: { default: string };
  };
} = /* @__PURE__ */ defineComponentConfig({
  root: 'shadow',
  delegatesFocus: true,
  formAssociated: true,
  styles: ['./open-input.css'],
  properties: {
    type: { default: 'text' },
    placeholder: { default: '' },
    label: { default: '' },
    name: { default: '', reflect: true },
    value: { default: '' },
    disabled: { default: false, reflect: true },
    required: { default: false },
    autocomplete: { default: '' },
    error: { default: '' },
  },
});

/** Form-associated text input with a label, an error slot and native validity. */
function OpenInput(props: {
  type: string;
  placeholder: string;
  label: string;
  name: string;
  value: string;
  disabled: boolean;
  required: boolean;
  autocomplete: string;
  error: string;
}): JSX.Element {
  // EVERY row-derived value below is spelled INLINE at its JSX position, on
  // purpose. The compiler derives a sink's dependency from the reads it can see
  // in the expression it emits: `hidden={noError}` sees a local, so it emits a
  // setup-time one-shot with no `error` edge and never refreshes; the member
  // read `props.error` inside the expression is what puts the sink on the
  // `error` row's refresh channel. Naming these in locals is therefore not
  // styling — it silently makes the whole error surface SSR-only.
  const hostOf = (event: Event): InputHost =>
    ((event.currentTarget as HTMLElement).getRootNode() as ShadowRoot).host as InputHost;

  return (
    <div class='flex flex-col gap-2' part='wrapper'>
      <label
        class='text-sm font-medium text-muted-foreground tracking-normal'
        part='label'
        for='open-input-control'
        hidden={props.label === ''}
      >
        {props.label}
        <span class='required-mark' aria-hidden='true' hidden={!props.required}>
          *
        </span>
      </label>
      <input
        class='control w-full px-3 py-2 font-sans text-base text-foreground rounded-md transition-[border-color,box-shadow] duration-200 ease-out placeholder:text-muted-foreground'
        part='control'
        id='open-input-control'
        data-form-validation='email'
        data-form-disabled=''
        data-form-value=''
        type={props.type}
        placeholder={props.placeholder}
        name={props.name}
        value={props.value}
        disabled={props.disabled}
        required={props.required}
        autocomplete={props.autocomplete === '' ? null : props.autocomplete}
        aria-invalid={props.error === '' ? null : 'true'}
        aria-describedby={props.error === '' ? null : 'open-input-error'}
        aria-errormessage={props.error === '' ? null : 'open-input-error'}
        onInput={(event: Event) => {
          const host = hostOf(event);
          const control = event.target as HTMLInputElement;
          // Synthetic events can still target a disabled control.
          if (control.disabled) {
            control.value = host.value;
            return;
          }
          host.value = control.value;
          if (host.getAttribute('value') !== control.value) {
            host.setAttribute('value', control.value);
          }
          host.dispatchEvent(
            new globalThis.CustomEvent('open-input', {
              detail: { value: control.value },
              bubbles: true,
              composed: true,
            }),
          );
        }}
        onChange={(event: Event) => {
          const control = event.target as HTMLInputElement;
          if (control.disabled) return;
          hostOf(event).dispatchEvent(
            new globalThis.CustomEvent('open-change', {
              detail: { value: control.value },
              bubbles: true,
              composed: true,
            }),
          );
        }}
        onFocus={(event: Event) => {
          hostOf(event).dispatchEvent(
            new globalThis.CustomEvent('open-focus', { bubbles: true, composed: true }),
          );
        }}
        onBlur={(event: Event) => {
          hostOf(event).dispatchEvent(
            new globalThis.CustomEvent('open-blur', { bubbles: true, composed: true }),
          );
        }}
      />
      <small
        id='open-input-error'
        role='alert'
        class='text-xs text-destructive'
        part='error'
        hidden={props.error === ''}
      >
        {props.error}
      </small>
    </div>
  );
}

export default OpenInput;

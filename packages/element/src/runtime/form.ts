import { OpenElementError } from '@openelement/protocol/errors';
import { active } from './env.ts';
import { onCleanup } from './signal.ts';

/** Typed FACE helper returned by `useFormInternals()`. */
export interface FormInternals {
  readonly internals: ElementInternals;
  setFormValue(
    value: File | string | FormData | null,
    state?: File | string | FormData | null,
  ): void;
  setValidity(flags?: ValidityStateFlags, message?: string, anchor?: HTMLElement): void;
  checkValidity(): boolean;
  reportValidity(): boolean;
  readonly validationMessage: string;
  readonly validity: ValidityState;
  readonly states: CustomStateSet;
  readonly form: HTMLFormElement | null;
}

function hasError(flags: ValidityStateFlags | undefined): boolean {
  if (!flags) return false;
  return Boolean(
    flags.badInput ||
    flags.customError ||
    flags.patternMismatch ||
    flags.rangeOverflow ||
    flags.rangeUnderflow ||
    flags.stepMismatch ||
    flags.tooLong ||
    flags.tooShort ||
    flags.typeMismatch ||
    flags.valueMissing,
  );
}

function localizedFallback(doc: Document | null, flags: ValidityStateFlags): string {
  if (doc) {
    const probe = doc.createElement('input');
    if (flags.valueMissing) {
      probe.required = true;
      if (probe.validationMessage) return probe.validationMessage;
    }
    if (flags.typeMismatch) {
      probe.type = 'email';
      probe.value = 'x';
      if (probe.validationMessage) return probe.validationMessage;
    }
    if (flags.patternMismatch) {
      probe.pattern = 'a';
      probe.value = 'b';
      if (probe.validationMessage) return probe.validationMessage;
    }
    if (flags.tooShort) {
      probe.minLength = 5;
      probe.value = 'a';
      if (probe.validationMessage) return probe.validationMessage;
    }
    if (flags.tooLong) {
      probe.maxLength = 1;
      probe.value = 'ab';
      if (probe.validationMessage) return probe.validationMessage;
    }
    if (flags.rangeUnderflow || flags.rangeOverflow || flags.stepMismatch) {
      probe.type = 'number';
      probe.step = '2';
      probe.min = '2';
      probe.max = '4';
      probe.value = flags.rangeUnderflow ? '0' : '9';
      if (probe.validationMessage) return probe.validationMessage;
    }
    const fallbackProbe = doc.createElement('input');
    fallbackProbe.required = true;
    if (fallbackProbe.validationMessage) return fallbackProbe.validationMessage;
  }
  return 'Invalid value.';
}

/** Return the typed ElementInternals helper for the active form-associated island. */
export function useFormInternals(): FormInternals {
  const env = active;
  const internals = env?.i;
  if (!env || !internals) {
    throw new OpenElementError(
      'OE_FORM_NOT_ASSOCIATED',
      'useFormInternals() requires a formAssociated island',
    );
  }
  const host = env.h;
  let touched = false;
  let invalid = false;
  const syncState = (): void => {
    const states = internals.states;
    if (!states) return;
    if (invalid && touched) states.add('invalid');
    else states.delete('invalid');
  };
  const touch = (): void => {
    touched = true;
    syncState();
  };
  const events = ['input', 'change'] as const;
  for (const type of events) host.addEventListener(type, touch);
  onCleanup(() => {
    for (const type of events) host.removeEventListener(type, touch);
  });

  return {
    internals,
    setFormValue(
      value: File | string | FormData | null,
      state?: File | string | FormData | null,
    ): void {
      if (state === undefined) internals.setFormValue(value);
      else internals.setFormValue(value, state);
    },
    setValidity(flags?: ValidityStateFlags, message?: string, anchor?: HTMLElement): void {
      invalid = hasError(flags);
      if (invalid) {
        const fallback =
          message && message.length > 0
            ? message
            : localizedFallback(host.ownerDocument ?? null, flags ?? {});
        internals.setValidity(flags ?? {}, fallback, anchor);
      } else {
        internals.setValidity(flags ?? {}, message, anchor);
      }
      syncState();
    },
    checkValidity(): boolean {
      touched = true;
      const valid = internals.checkValidity();
      syncState();
      return valid;
    },
    reportValidity(): boolean {
      touched = true;
      const valid = internals.reportValidity();
      syncState();
      return valid;
    },
    get validationMessage(): string {
      return internals.validationMessage;
    },
    get validity(): ValidityState {
      return internals.validity;
    },
    get states(): CustomStateSet {
      return internals.states;
    },
    get form(): HTMLFormElement | null {
      return internals.form;
    },
  };
}

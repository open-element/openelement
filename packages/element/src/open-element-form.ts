/**
 * Element-local `ElementInternals` form-value channel for generated form-associated
 * elements (`generated-element/form.ts`). The shell owns the single element-lifetime
 * `ElementInternals` record shared with closed-root discovery, so this controller
 * consumes that injected record instead of calling `attachInternals()` a second time.
 */
export class ElementFormController {
  #internals?: ElementInternals;

  attachWith(getInternals: () => ElementInternals | undefined): ElementInternals | undefined {
    if (this.#internals) return this.#internals;
    this.#internals = getInternals();
    return this.#internals;
  }

  get internals(): ElementInternals | undefined {
    return this.#internals;
  }

  setFormValue(
    value: File | string | FormData | null,
    state?: File | string | FormData | null,
  ): void {
    this.#internals?.setFormValue(value, state);
  }
}

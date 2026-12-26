/**
 * open-quote-preview — Lit T0 progressive enhancer for the homepage native form
 * demo. Without JS, the native <form> renders a valid initial quote and submits
 * natively; when visible with JS enabled, changing quantity recalculates the
 * subtotal in place without replacing DOM nodes or losing focus.
 */
import { LitElement } from 'lit';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'open-quote-preview',
  root: 'light',
  hydrate: 'visible',
  ssr: false,
});

export default class OpenQuotePreview extends LitElement {
  private controller: AbortController | null = null;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  protected override shouldUpdate(): boolean {
    return false;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    const form = this.querySelector<HTMLFormElement>('form');
    const input = this.querySelector<HTMLInputElement>('input[type="number"]');
    const total = this.querySelector<HTMLElement>('[data-quote-total]');
    const status = this.querySelector<HTMLElement>('[data-quote-status]');
    if (!form || !input || !total) return;

    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const { signal } = controller;

    const unitPrice = Number.parseInt(this.dataset.unitPrice ?? '29', 10) || 29;
    const currency = this.dataset.currency ?? '$';
    const submittedTemplate = this.dataset.submittedLabel ?? 'Updated in place: {total}';

    const recalc = (): string => {
      const raw = Number.parseInt(input.value, 10);
      const qty = Number.isFinite(raw) ? Math.min(50, Math.max(1, raw)) : 1;
      const formatted = `${currency}${qty * unitPrice}`;
      if (total.textContent !== formatted) total.textContent = formatted;
      return formatted;
    };

    input.addEventListener('input', recalc, { signal });
    form.addEventListener(
      'submit',
      (event) => {
        event.preventDefault();
        const formatted = recalc();
        if (status) {
          status.textContent = submittedTemplate.replace('{total}', formatted);
        }
      },
      { signal },
    );
  }

  override disconnectedCallback(): void {
    this.controller?.abort();
    this.controller = null;
    super.disconnectedCallback();
  }
}

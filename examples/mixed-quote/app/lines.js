import { unitPrice } from './price.js';
import { LitElement, html } from 'lit';

export class Lines extends LitElement {
  static properties = { quantity: { type: Number } };
  change(event) {
    this.dispatchEvent(
      new CustomEvent('quote-updated', { bubbles: true, composed: true, detail: event.detail }),
    );
  }
  render() {
    return html`<h3>Notebooks</h3>
      <p>Total: ${this.quantity * unitPrice}</p>
      <order-quantity
        ?hidden=${this.quantity >= 99}
        quantity=${this.quantity}
        @quantity-change=${this.change}
      >
        <a href=${'/' + (this.quantity + 1)}>Add one</a>
      </order-quantity>`;
  }
}
export const view = (quantity) => html`<quote-lines quantity=${quantity}></quote-lines>`;
export const linesKey = import.meta.env.DEV ? '__QUOTE_REVISION__-' + Number(unitPrice) : undefined;

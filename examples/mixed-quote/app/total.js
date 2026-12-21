import { unitPrice } from './price.js';
import { LitElement, html } from 'lit';
export class Total extends LitElement {
  static properties = { quantity: { type: Number } };
  add(event) {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    this.quantity++;
  }
  render() {
    return html`<h2>Total: ${this.quantity * unitPrice}</h2>
      <a ?hidden=${this.quantity >= 99} href=${'/lit/' + (this.quantity + 1)} @click=${this.add}
        >Add one</a
      >`;
  }
}
export const total = (quantity) => html`<quote-total quantity=${quantity}></quote-total>`;
export const totalKey = import.meta.env.DEV ? '__QUOTE_REVISION__-' + Number(unitPrice) : undefined;

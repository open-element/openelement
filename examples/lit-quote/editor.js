import { LitElement, html } from 'lit';

export class QuoteEditor extends LitElement {
  static properties = {
    price: { type: Number },
    quantity: { type: Number },
    reference: { type: String },
  };

  constructor() {
    super();
    this.quantity = 1;
  }

  firstUpdated() {
    // The user may already have selected a different quantity in the server form.
    this.quantity = Number(this.renderRoot.querySelector('select').value);
  }

  render() {
    return html`<form method="post" action="/edit">
      <label
        >Quantity
        <select name="quantity" @change=${(event) => (this.quantity = Number(event.target.value))}>
          <option value="1" ?selected=${this.quantity === 1}>1</option>
          <option value="2" ?selected=${this.quantity === 2}>2</option>
          <option value="3" ?selected=${this.quantity === 3}>3</option>
        </select>
      </label>
      <p>
        <label
          >Reference (included in the link)
          <input name="reference" maxlength="32" value=${this.reference ?? ''} />
        </label>
      </p>
      <p>Estimate: <output>${this.quantity * this.price}</output></p>
      <button>Calculate on server</button>
    </form>`;
  }
}

export const editorKey = import.meta.env.DEV ? '__EDITOR_REVISION__' : undefined;

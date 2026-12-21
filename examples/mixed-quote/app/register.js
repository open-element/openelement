import { unitPrice } from './price.js';
import Editor from './editor.js';
import Quantity from './quantity.js';

export { Editor, Quantity };

export function register() {
  customElements.define('order-editor', Editor);
  customElements.define('order-quantity', Quantity);
}

export function updateQuantity(editor, detail) {
  editor.order = { name: 'Total: ' + detail * unitPrice };
  const button = editor.querySelector('order-quantity');
  button.quantity = detail;
  button.hidden = detail >= 99;
}

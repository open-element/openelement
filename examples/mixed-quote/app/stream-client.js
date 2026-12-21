import { Editor, Quantity, updateQuantity } from './register.js';

// Definition is global to the tag. The parser can connect a later host before
// its declarative shadow template exists. Wait for that host's closing marker.
function streamed(Base) {
  return class extends Base {
    static observedAttributes = [...Base.observedAttributes, 'defer-hydration'];
    connectedCallback() {
      if (!this.hasAttribute('defer-hydration')) super.connectedCallback();
    }
    attributeChangedCallback(name, before, after) {
      if (name !== 'defer-hydration') return super.attributeChangedCallback(name, before, after);
      if (after === null && this.isConnected) super.connectedCallback();
    }
  };
}

document.addEventListener('quantity-change', ({ target, detail }) => {
  const editor = target instanceof Element && target.closest('order-editor');
  if (editor) updateQuantity(editor, detail);
});
customElements.define('order-editor', streamed(Editor));
customElements.define('order-quantity', streamed(Quantity));

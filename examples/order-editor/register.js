import { attachContextProvider } from '@openelement/element';
import { currency } from './order-context.js';
import { initialOrder } from './order.ts';
import JsOrder from './app/components/order-jsx.jsx';
import TsOrder from './app/components/order-tsx.tsx';
attachContextProvider(document.querySelector('main'), currency, 'CNY');
customElements.define('order-jsx', JsOrder);
customElements.define('order-tsx', TsOrder);

for (const tag of ['order-jsx', 'order-tsx']) {
  const element = document.querySelector(tag);
  element.product = initialOrder.product;
  element.unitPrice = initialOrder.unitPrice;
}

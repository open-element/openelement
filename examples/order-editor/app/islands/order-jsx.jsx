import { useContext } from '@openelement/element/lifecycle';
import { currency } from '../../order-context.js';
import { defineIslandConfig } from '@openelement/router';
import { signal } from '@openelement/element';
import { total } from '../../pricing.js';

export const openElement = defineIslandConfig({
  tag: 'order-jsx',
  root: 'shadow',
  hydrate: 'load',
  ssr: true,
  dsd: true,
  properties: { product: { default: 'Notebook' }, unitPrice: { default: 25 } },
});

/** @param {{ product: string, unitPrice: number }} props */
export default function OrderJsx(props) {
  const quantity = signal(1);
  const unit = useContext(currency);
  return (
    <form>
      <h2>{props.product}</h2>
      <input type='hidden' name='product' value={props.product} />
      <label>
        Quantity{' '}
        <input
          name='quantity'
          type='number'
          min='1'
          value={quantity.value}
          onInput={(/** @type {Event} */ event) => {
            quantity.value = Number(/** @type {HTMLInputElement} */ (event.currentTarget).value);
          }}
        />
      </label>
      <p>
        Total ({unit.value}): <output>{total(props.unitPrice, quantity.value)}</output>
      </p>
      <button type='submit'>Submit order</button>
      <slot></slot>
    </form>
  );
}

import { defineIslandConfig } from '@openelement/router';
import { createQuote } from '../quote.ts';

export const openElement = defineIslandConfig({
  root: 'shadow',
  hydrate: 'load',
  ssr: true,
  dsd: true,
  properties: { price: { default: 0 } },
});
export default function QuoteEditor(props: { price: number }) {
  const model = createQuote(props.price);
  return (
    <form method='post' action='/edit'>
      <label for='quantity'>Quantity</label>
      <select
        id='quantity'
        name='quantity'
        onChange={(event: Event) => {
          model.quantity.value = Number((event.currentTarget as HTMLSelectElement).value);
        }}
      >
        <option value='1'>1</option>
        <option value='2'>2</option>
        <option value='3'>3</option>
      </select>
      <p>
        Initial: <span>{model.initialTotal}</span>
      </p>
      <p>
        Total: <output>{model.total.value}</output>
      </p>
      <button type='submit'>Calculate quote</button>
    </form>
  );
}

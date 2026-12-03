import { definePage } from '@openelement/router';
import Terms from '../components/terms.tsx';
import { calculate, unitPrice } from '../quote.ts';

export function loader() {
  return { product: 'Notebook', price: unitPrice, quantity: 1 };
}
export function Page(props: { product: string; price: number; quantity: number }) {
  if (props.quantity < 1)
    return (
      <main>
        <h1>Invalid quote</h1>
      </main>
    );
  const total = calculate(props.price, props.quantity);
  return (
    <main>
      <h1>Read-only quote</h1>
      <p>{props.product}</p>
      <p>Total: {total}</p>
      <Terms {...props} />
    </main>
  );
}
export default definePage(Page);

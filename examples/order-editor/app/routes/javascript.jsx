import { initialOrder } from '../../order.ts';
import '../islands/order-scope.tsx';
import '../islands/order-jsx.jsx';
import '../islands/order-tsx.tsx';

export function loader() {
  return initialOrder;
}

/** @param {{ data: { product: string } }} pageProps */
export default function Page({ data }) {
  const props = data;
  return (
    <main>
      <h1>{props.product} order</h1>
      <order-scope>
        <order-jsx>
          <p>JSX order terms</p>
        </order-jsx>
        <order-tsx>
          <p>TSX order terms</p>
        </order-tsx>
      </order-scope>
    </main>
  );
}

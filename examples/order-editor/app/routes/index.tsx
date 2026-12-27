import type { PageProps } from '@openelement/router';
import { initialOrder } from '../../order.ts';
import '../components/order-scope.tsx';
import '../components/order-jsx.jsx';
import '../components/order-tsx.tsx';

export function loader() {
  return initialOrder;
}

export default function Page({ data }: PageProps<typeof loader>) {
  const props = data!;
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

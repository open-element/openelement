import { Form } from '@openelement/router';
import LiveCounter from './live-counter.tsx';

interface ItemsPageProps {
  rows: Array<{ id: string; label: string }>;
  itemsValue: string;
}

export default function ItemsPage(props: ItemsPageProps) {
  const rows = props.rows ?? [];
  const itemsValue = props.itemsValue ?? 'a,b';
  return (
    <main>
      <h1>items list</h1>
      <Form enhance action="/items" method="post" id="items-form">
        <input type="hidden" name="items" value={itemsValue} />
        <button id="prepend" type="submit" name="intent" value="prepend">
          Prepend
        </button>
        <button id="reverse" type="submit" name="intent" value="reverse">
          Reverse
        </button>
      </Form>
      <ul>
        {rows.map((item) => (
          <li key={item.id}>
            <span class="row-label">{item.label}</span>
            <LiveCounter />
          </li>
        ))}
      </ul>
    </main>
  );
}

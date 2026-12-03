import { definePage } from '@openelement/router';

export function GuardedPage(props: {
  blocked: boolean;
  includeNote: boolean;
  price: number;
  quantity: number;
  note: string;
}) {
  if (props.blocked) {
    if (props.includeNote) return 'Order unavailable';
    return <p>Order blocked</p>;
  }
  const total = props.price * props.quantity;
  if (!props.includeNote) return <p id="total">{total}</p>;
  const note = props.note.trim();
  return (
    <main>
      <p id="total">{total}</p>
      <p id="note">{note}</p>
    </main>
  );
}

export default definePage(GuardedPage, {
  props() {
    return { blocked: false, includeNote: true, price: 9, quantity: 3, note: ' <b>quote</b> ' };
  },
});

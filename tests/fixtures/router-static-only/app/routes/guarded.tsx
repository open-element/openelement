export default function GuardedPage() {
  const props = {
    blocked: false,
    includeNote: true,
    price: 9,
    quantity: 3,
    note: ' <b>quote</b> ',
  };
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

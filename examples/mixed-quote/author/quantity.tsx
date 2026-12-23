export const openElement = { root: 'shadow', properties: { quantity: { default: 1 } } };
export default function Quantity(props: { quantity: number }) {
  return (
    <button
      type='button'
      onClick={(event: Event) => {
        if (props.quantity >= 99) return;
        event.currentTarget?.dispatchEvent(
          new CustomEvent('quantity-change', {
            detail: props.quantity + 1,
            bubbles: true,
            composed: true,
          }),
        );
      }}
    >
      Add one
    </button>
  );
}

export const openElement = {
  root: 'shadow',
  properties: { order: { attribute: false, default: {} } },
};
export default function Editor(props: { order: { name: string } }) {
  return (
    <article>
      <h2>{props.order?.name ?? 'Order'}</h2>
      <slot />
    </article>
  );
}

export const openElement = {
  root: 'shadow',
};

function WtrInferredProps(props: { price?: number; label?: string; active?: boolean }) {
  return (
    <output id='seat' data-active={String(props.active)}>
      {props.label}:{props.price}:{String(props.active)}
    </output>
  );
}

export default WtrInferredProps;

export default function Terms(props: { product: string }) {
  return (
    <section>
      <h2>Terms</h2>
      <p>{props.product} ships in five business days.</p>
    </section>
  );
}

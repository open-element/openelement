import DeferredCounter from '../components/deferred-counter';

export default function DeferredCapabilityRoute() {
  return (
    <main>
      <h1>Deferred capability</h1>
      <div style='height: 240vh' aria-hidden='true'></div>
      <DeferredCounter hydrate='visible' />
    </main>
  );
}

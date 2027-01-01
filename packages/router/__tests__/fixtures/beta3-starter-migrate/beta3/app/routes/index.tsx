export default function HomePage() {
  const total = globalThis.Math.max(1, 2);
  return (
    <main data-total={total}>
      <div class='counter-panel'>
        <my-counter></my-counter>
      </div>
      <div class='timer-panel'>
        <live-timer></live-timer>
      </div>
    </main>
  );
}

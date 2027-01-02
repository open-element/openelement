import LiveCounter from '../components/live-counter.tsx';

export const render = 'dynamic';
export const stream = true;
export const head = { title: 'request-time fixture — stream' };

export default function StreamRoute() {
  return (
    <main data-route="stream">
      <h1>streaming response</h1>
      <p id="stream-marker">stream body chunk</p>
      <LiveCounter />
    </main>
  );
}

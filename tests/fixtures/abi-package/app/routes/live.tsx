import { definePage } from '@openelement/router';

/**
 * The consumer page for the I5 three-engine lifecycle rows: TWO independent
 * instances of the SAME composing light island. Each has its own local signal
 * and its own host property, so an update on one must never leak into the other.
 * The second host is also the disconnect/reconnect subject.
 */
export function Live() {
  return (
    <main class="live-home">
      <stock-live id="first" label="alpha"></stock-live>
      <stock-live id="second" label="beta"></stock-live>
    </main>
  );
}

export default definePage(Live, { head: { title: 'stock live' } });

/**
 * static-only home route — a plain server-rendered page with no live state,
 * event handlers, or side-effect CSS, so the root build stays zero-island.
 */

export default function HomePage() {
  return (
    <main>
      <h1 id='home-marker'>static-only fixture home</h1>
    </main>
  );
}

export const head = { title: 'static-only fixture — home' };

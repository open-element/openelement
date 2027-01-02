/**
 * /404 — styled not-found page: unmatched paths render this route with a 404
 * status; the page carries no canonical link.
 */
export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — not found' };

export default function NotFoundRoute() {
  return (
    <main>
      <h1 id='styled-404'>app-flow-native styled not found</h1>
      <p>The requested note or page does not exist.</p>
      <a id='back-home' href='/'>
        Home
      </a>
    </main>
  );
}

/**
 * /boom — DYNAMIC page whose loader always throws: the route's ErrorBoundary
 * renders the failure with status 500 and no canonical link.
 */
import type { ErrorBoundaryProps } from '@openelement/router';

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — boom' };

export function loader(): never {
  throw new Error('boom-loader');
}

export function ErrorBoundary({ error, status }: ErrorBoundaryProps) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <main>
      <h1 id='boundary'>boom boundary: {message}</h1>
      <p id='boom-status'>{`status=${status}`}</p>
    </main>
  );
}

export default function BoomRoute() {
  return (
    <main>
      <h1>boom page</h1>
    </main>
  );
}

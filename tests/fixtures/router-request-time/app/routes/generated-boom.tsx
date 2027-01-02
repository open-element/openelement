import type { ErrorBoundaryProps } from '@openelement/router';
import GeneratedPageBoomCard from '../components/generated-page-boom.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — generated boom' };

export function loader(): never {
  throw new Error('generated-page-boom');
}

export function ErrorBoundary(_props: ErrorBoundaryProps) {
  return (
    <main id="generated-boom-boundary">
      <h1>500 Internal Server Error</h1>
      <p>generated boom boundary</p>
    </main>
  );
}

export default function GeneratedBoomRoute() {
  return <GeneratedPageBoomCard title="generated normal" note="not rendered" />;
}

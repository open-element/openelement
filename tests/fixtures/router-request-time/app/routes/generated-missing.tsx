/**
 * M11-2 generated page not-found consumer: a loader `notFound()` answers the
 * 404 status page without rendering the page host.
 */
import { notFound } from '@openelement/router';
import '../components/generated-page-missing.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — generated missing' };

export function loader(): never {
  throw notFound();
}

export default function GeneratedMissingRoute() {
  return (
    <generated-page-missing title="unused" note="unused"></generated-page-missing>
  );
}

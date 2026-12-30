/**
 * /shared — a route whose enhanced form lives in an IMPORTED module (#577).
 */
import '../components/page-shared.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — shared' };

export default function SharedRoute() {
  return <shared-page></shared-page>;
}

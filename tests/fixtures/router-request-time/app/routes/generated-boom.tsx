/**
 * M11-2 generated page error consumer: the loader always throws, so the runtime
 * answers the 500 failure channel.
 */
import '../components/generated-page-boom.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — generated boom' };

export function loader(): never {
  throw new Error('generated-page-boom');
}

export default function GeneratedBoomRoute() {
  return (
    <generated-page-boom title="generated normal" note="not rendered"></generated-page-boom>
  );
}

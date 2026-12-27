/**
 * /awaited — M14-3 fixture: a server function page that awaits a
 * deterministic promise in a text child and in a nested server component prop.
 */
import { AwaitedValue } from '../components/awaited-value.tsx';

function settled(value: string) {
  return Promise.resolve(value);
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — awaited' };

export default async function AwaitedPage() {
  return (
    <main>
      <p id="awaited-marker">{await settled('awaited-settled-value')}</p>
      <AwaitedValue value={await settled('awaited-prop-settled-value')} />
    </main>
  );
}

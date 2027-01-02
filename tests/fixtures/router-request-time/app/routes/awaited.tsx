import type { LoaderContext, PageProps } from '@openelement/router';
import { AwaitedValue } from '../components/awaited-value.tsx';

interface AwaitedData {
  value: string;
  propValue: string;
}

async function settled(value: string): Promise<string> {
  await Promise.resolve();
  return value;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — awaited' };

export async function loader(_ctx: LoaderContext): Promise<AwaitedData> {
  const [value, propValue] = await Promise.all([
    settled('awaited-settled-value'),
    settled('awaited-prop-settled-value'),
  ]);
  return { value, propValue };
}

export default function AwaitedPage({ data }: PageProps<AwaitedData>) {
  return (
    <main>
      <p id="awaited-marker">{data?.value}</p>
      <AwaitedValue value={data?.propValue ?? ''} />
    </main>
  );
}

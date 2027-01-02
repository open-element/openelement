import type { LoaderContext, PageProps } from '@openelement/router';
import DecoupledPage from '../components/page-decoupled.tsx';

interface DecoupledData {
  marker: string | null;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — decoupled' };

export function loader(ctx: LoaderContext): DecoupledData {
  return { marker: ctx.searchParams.get('marker') };
}

export default function DecoupledRoute({ data }: PageProps<DecoupledData>) {
  const raw = data?.marker ?? null;
  const marker = raw === null ? 'content element: no marker' : `content element: ${raw}`;
  return <DecoupledPage marker={marker} />;
}

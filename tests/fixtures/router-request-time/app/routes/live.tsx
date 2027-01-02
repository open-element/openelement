import type { LoaderContext, PageProps } from '@openelement/router';
import LivePage from '../components/page-live.tsx';

interface LiveData {
  x: string;
  nonce: number;
}

let requestCounter = 0;

export const render = 'dynamic';
export const head = { title: 'request-time fixture — live' };

export function loader(ctx: LoaderContext): LiveData {
  requestCounter += 1;
  return {
    x: ctx.searchParams.get('x') ?? '',
    nonce: requestCounter,
  };
}

export default function LiveRoute({ data }: PageProps<LiveData>) {
  return (
    <LivePage
      xText={`x=${data?.x ?? ''}`}
      nonceText={`nonce=${data?.nonce ?? 0}`}
    />
  );
}

/**
 * /live — request-time rendered page (render mode 'dynamic').
 */
import type { PageProps } from '@openelement/router';
import '../components/page-live.tsx';

interface LiveData {
  x: string;
  nonce: number;
}

let requestCounter = 0;

export const render = 'dynamic';
export const head = { title: 'request-time fixture — live' };

export function loader(ctx: { request: Request }): LiveData {
  const url = new URL(ctx.request.url);
  requestCounter += 1;
  return {
    x: url.searchParams.get('x') ?? '',
    nonce: requestCounter,
  };
}

export default function LiveRoute({ data }: PageProps<typeof loader>) {
  const xText = `x=${data!.x}`;
  const nonceText = `nonce=${data!.nonce}`;
  return <live-page xText={xText} nonceText={nonceText}></live-page>;
}

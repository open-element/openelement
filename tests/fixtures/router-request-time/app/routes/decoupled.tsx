/**
 * /decoupled — regression fixture for #960 (registration decoupling).
 * The page component is a generated element nested in a direct page; the
 * request-scoped marker flows request -> loader data -> page attribute -> host.
 */
import type { PageProps } from '@openelement/router';
import '../components/page-decoupled.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — decoupled' };

export function loader(ctx: { request: Request }) {
  return { marker: new URL(ctx.request.url).searchParams.get('marker') };
}

export default function DecoupledRoute({ data }: PageProps<typeof loader>) {
  const raw = data!.marker;
  const marker = raw === null ? 'content element: no marker' : `content element: ${raw}`;
  return <decoupled-page marker={marker}></decoupled-page>;
}

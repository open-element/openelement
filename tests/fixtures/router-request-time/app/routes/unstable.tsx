/**
 * /unstable — failure channel regression page (#943 amendment).
 */
import { notFound, redirect } from '@openelement/router';
import '../components/page-unstable.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — unstable' };

export function loader(ctx: { request: Request }): never {
  const kind = new URL(ctx.request.url).searchParams.get('kind') ?? '404';
  if (kind === 'redirect') throw redirect('/live');
  notFound('unstable gone');
}

export default function UnstableRoute() {
  return <unstable-page></unstable-page>;
}

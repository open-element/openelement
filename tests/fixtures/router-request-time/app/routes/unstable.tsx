import { redirect } from '@openelement/router';
import type { LoaderContext, PageProps } from '@openelement/router';

interface UnstableData {
  kind: string;
}

const NOT_FOUND_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>404 — Not Found</title></head>' +
  '<body><main><h1>404 Not Found</h1><p>loader response short-circuit</p></main></body></html>';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — unstable' };

export function loader(ctx: LoaderContext) {
  const kind = ctx.searchParams.get('kind') ?? 'ok';
  if (kind === 'redirect') return redirect('/live?x=from-loader');
  if (kind === 'missing') {
    return new Response(NOT_FOUND_HTML, {
      status: 404,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }
  return { kind };
}

export default function UnstableRoute({ data }: PageProps<UnstableData>) {
  return (
    <main>
      <h1>unstable page</h1>
      <p id="unstable-kind">{data?.kind ?? ''}</p>
    </main>
  );
}

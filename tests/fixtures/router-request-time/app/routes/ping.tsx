import { fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';
import PingPage from '../components/page-ping.tsx';

interface PingLoaderData {
  moved: string | null;
}

interface PingActionData {
  error: string;
}

const RAW_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>raw</title></head>' +
  '<body><h1>raw</h1></body></html>';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — ping' };

export function loader(ctx: LoaderContext): PingLoaderData {
  return { moved: ctx.searchParams.get('moved') };
}

export async function action(ctx: ActionContext) {
  const form = await ctx.formData();
  const intent = String(form.get('intent') ?? '');
  if (intent === 'raw') {
    return new Response(RAW_HTML, {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }
  if (intent === 'mv307') return redirect('/ping?moved=1', 307);
  if (intent === 'boom') throw new Error('boom-action');
  if (intent !== 'ping') {
    return fail(422, { error: 'intent missing' } satisfies PingActionData);
  }
  return redirect('/ping?moved=ping');
}

export default function PingRoute({ data, actionData }: PageProps<PingLoaderData, PingActionData>) {
  return (
    <PingPage
      movedText={`moved=${data?.moved ?? ''}`}
      error={actionData?.error ?? ''}
    />
  );
}

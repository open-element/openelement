import { fail } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';
import { parse as parseCookie } from 'hono/utils/cookie';
import SetHeaderPage from '../components/page-set-header.tsx';

type Identity = 'bearer' | 'session' | 'anonymous';

interface SetHeaderLoaderData {
  identity: Identity;
  done: string;
}

interface SetHeaderActionData {
  error: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — set-header' };

export function loader(ctx: LoaderContext): SetHeaderLoaderData {
  const token = ctx.request.headers.get('x-proof-env-token')?.trim() ?? '';
  let identity: Identity = 'anonymous';
  if (token.length > 0 && ctx.request.headers.get('authorization') === `Bearer ${token}`) {
    identity = 'bearer';
  } else {
    const session = parseCookie(ctx.request.headers.get('cookie') ?? '').oe_session;
    if (session === 'stub-ok') identity = 'session';
  }
  return { identity, done: ctx.searchParams.get('done') ?? '' };
}

export async function action(ctx: ActionContext) {
  const form = await ctx.formData();
  if (String(form.get('mode') ?? '') === 'fail') {
    return fail(422, { error: 'set-header failed' } satisfies SetHeaderActionData);
  }
  return new Response(null, {
    status: 303,
    headers: {
      location: '/set-header?done=1',
      'set-cookie': 'oe_session=stub-ok; HttpOnly; Path=/; SameSite=Lax',
    },
  });
}

export default function SetHeaderRoute({
  data,
  actionData,
}: PageProps<SetHeaderLoaderData, SetHeaderActionData>) {
  return (
    <SetHeaderPage
      doneText={`done=${data?.done ?? ''}`}
      identity={data?.identity ?? 'anonymous'}
      error={actionData?.error ?? ''}
    />
  );
}

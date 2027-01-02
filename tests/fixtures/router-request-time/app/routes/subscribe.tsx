import { fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';
import * as v from 'valibot';
import SubscribePage from '../components/page-subscribe.tsx';

const subscribeSchema = v.object({
  email: v.pipe(v.string(), v.email('a valid email is required')),
});

interface SubscribeLoaderData {
  welcome: string | null;
}

interface SubscribeActionData {
  error: string;
  email: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — subscribe (valibot)' };

export function loader(ctx: LoaderContext): SubscribeLoaderData {
  return { welcome: ctx.searchParams.get('welcome') };
}

export async function action(ctx: ActionContext) {
  const form = await ctx.formData();
  const email = String(form.get('email') ?? '');
  const parsed = v.safeParse(subscribeSchema, { email });
  if (!parsed.success) {
    return fail(422, {
      error: parsed.issues[0]?.message ?? 'invalid input',
      email,
    } satisfies SubscribeActionData);
  }
  return redirect(`/subscribe?welcome=${encodeURIComponent(parsed.output.email)}`);
}

export default function SubscribeRoute({
  data,
  actionData,
}: PageProps<SubscribeLoaderData, SubscribeActionData>) {
  return (
    <SubscribePage
      email={actionData?.email ?? ''}
      welcomeText={`welcome=${data?.welcome ?? ''}`}
      error={actionData?.error ?? ''}
    />
  );
}

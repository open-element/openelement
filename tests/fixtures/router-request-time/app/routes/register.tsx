import { fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';
import { z } from 'zod';
import RegisterPage from '../components/page-register.tsx';

const registerSchema = z.object({
  email: z.email({ error: 'a valid email is required' }),
});

interface RegisterLoaderData {
  welcome: string | null;
}

interface RegisterActionData {
  error: string;
  email: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — register (zod)' };

export function loader(ctx: LoaderContext): RegisterLoaderData {
  return { welcome: ctx.searchParams.get('welcome') };
}

export async function action(ctx: ActionContext) {
  const form = await ctx.formData();
  const email = String(form.get('email') ?? '');
  const parsed = registerSchema.safeParse({ email });
  if (!parsed.success) {
    return fail(422, {
      error: parsed.error.issues[0]?.message ?? 'invalid input',
      email,
    } satisfies RegisterActionData);
  }
  return redirect(`/register?welcome=${encodeURIComponent(parsed.data.email)}`);
}

export default function RegisterRoute({
  data,
  actionData,
}: PageProps<RegisterLoaderData, RegisterActionData>) {
  return (
    <RegisterPage
      email={actionData?.email ?? ''}
      welcomeText={`welcome=${data?.welcome ?? ''}`}
      error={actionData?.error ?? ''}
    />
  );
}

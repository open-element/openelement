/**
 * /register — zod validation recipe (0.42.0-alpha.4): the action validates
 * with zod inside the route action; framework stays validation-agnostic.
 */
import {
  fail,
  redirect,
  type OpenElementActionFailure,
  type PageProps,
} from '@openelement/router';
import { z } from 'zod';
import '../components/page-register.tsx';

const registerSchema = z.object({
  email: z.email({ error: 'a valid email is required' }),
});

interface RegisterActionData {
  error?: string;
  email?: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — register (zod)' };

export function loader(ctx: { request: Request }) {
  return { welcome: new URL(ctx.request.url).searchParams.get('welcome') ?? '' };
}

export function action(ctx: { formData: FormData }): OpenElementActionFailure<RegisterActionData> {
  const parsed = registerSchema.safeParse({ email: String(ctx.formData.get('email') ?? '') });
  if (!parsed.success) {
    return fail(422, {
      error: parsed.error.issues[0]?.message ?? 'invalid input',
      email: String(ctx.formData.get('email') ?? ''),
    });
  }
  throw redirect(`/register?welcome=${encodeURIComponent(parsed.data.email)}`);
}

export default function RegisterRoute({
  data,
  actionData,
}: PageProps<typeof loader, typeof action>) {
  const action = actionData as RegisterActionData | undefined;
  const email = action?.email ?? '';
  const welcomeText = `welcome=${data!.welcome}`;
  const hasError = action?.error ? 1 : 0;
  return (
    <register-page email={email} welcomeText={welcomeText} hasError={hasError}></register-page>
  );
}

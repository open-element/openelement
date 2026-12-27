/**
 * /subscribe — valibot validation recipe (0.42.0-alpha.4).
 */
import {
  fail,
  redirect,
  type OpenElementActionFailure,
  type PageProps,
} from '@openelement/router';
import * as v from 'valibot';
import '../components/page-subscribe.tsx';

const subscribeSchema = v.object({
  email: v.pipe(v.string(), v.email('a valid email is required')),
});

interface SubscribeActionData {
  error?: string;
  email?: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — subscribe (valibot)' };

export function loader(ctx: { request: Request }) {
  return { welcome: new URL(ctx.request.url).searchParams.get('welcome') ?? '' };
}

export function action(ctx: { formData: FormData }): OpenElementActionFailure<SubscribeActionData> {
  const email = String(ctx.formData.get('email') ?? '');
  const parsed = v.safeParse(subscribeSchema, { email });
  if (!parsed.success) {
    return fail(422, {
      error: parsed.issues[0]?.message ?? 'invalid input',
      email,
    });
  }
  throw redirect(`/subscribe?welcome=${encodeURIComponent(parsed.output.email)}`);
}

export default function SubscribeRoute({
  data,
  actionData,
}: PageProps<typeof loader, typeof action>) {
  const action = actionData as SubscribeActionData | undefined;
  const email = action?.email ?? '';
  const welcomeText = `welcome=${data!.welcome}`;
  const hasError = action?.error ? 1 : 0;
  return (
    <subscribe-page email={email} welcomeText={welcomeText} hasError={hasError}></subscribe-page>
  );
}

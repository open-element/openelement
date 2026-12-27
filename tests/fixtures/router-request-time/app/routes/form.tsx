/**
 * /form — request-time page exercising the ADR-0120 action protocol:
 * - empty submission -> fail(422, data) -> 422 re-render with the echo;
 * - valid submission -> redirect (PRG) with the value in the URL;
 * - named action 'shout' via formaction='?/shout'.
 */
import {
  fail,
  redirect,
  type OpenElementActionFailure,
  type PageProps,
} from '@openelement/router';
import '../components/page-form.tsx';

interface FormActionData {
  error?: string;
  message?: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — form' };

export function loader(ctx: { request: Request }) {
  return { echoed: new URL(ctx.request.url).searchParams.get('echoed') };
}

export const actions = {
  default(ctx: { formData: FormData }): OpenElementActionFailure<FormActionData> {
    const message = String(ctx.formData.get('message') ?? '').trim();
    if (!message) {
      return fail(422, { error: 'message is required', message } satisfies FormActionData);
    }
    throw redirect(`/form?echoed=${encodeURIComponent(message)}`);
  },
  styled(): never {
    throw redirect('/styled/42', 303);
  },
  shout(ctx: { formData: FormData }): never {
    const message = String(ctx.formData.get('message') ?? '').trim() || 'silence';
    throw redirect(`/live?x=${encodeURIComponent(message.toUpperCase())}`);
  },
};

export default function FormRoute({
  data,
  actionData,
}: PageProps<typeof loader, typeof actions>) {
  const action = actionData as FormActionData | undefined;
  const message = action?.message ?? '';
  const echoText = `echo=${data?.echoed ?? ''}`;
  const hasError = action?.error ? 1 : 0;
  return <form-page message={message} echoText={echoText} hasError={hasError}></form-page>;
}

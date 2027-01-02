import { fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';
import FormPage from '../components/page-form.tsx';

interface FormLoaderData {
  echoed: string | null;
}

interface FormActionData {
  error: string;
  message: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — form' };

export function loader(ctx: LoaderContext): FormLoaderData {
  return { echoed: ctx.searchParams.get('echoed') };
}

export async function action(ctx: ActionContext) {
  const form = await ctx.formData();
  const message = String(form.get('message') ?? '').trim();
  if (!message) {
    return fail(422, { error: 'message is required', message } satisfies FormActionData);
  }
  return redirect(`/form?echoed=${encodeURIComponent(message)}`);
}

export default function FormRoute({ data, actionData }: PageProps<FormLoaderData, FormActionData>) {
  return (
    <FormPage
      message={actionData?.message ?? ''}
      echoText={`echo=${data?.echoed ?? ''}`}
      error={actionData?.error ?? ''}
    />
  );
}

import { fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';
import RegionsPage from '../components/page-regions.tsx';

interface RegionsLoaderData {
  echoed: string | null;
}

interface RegionsActionData {
  error: string;
  message: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — morph preservation' };

export function loader(ctx: LoaderContext): RegionsLoaderData {
  return { echoed: ctx.searchParams.get('echoed') };
}

export async function action(ctx: ActionContext) {
  const form = await ctx.formData();
  const message = String(form.get('message') ?? '').trim();
  if (!message) {
    return fail(422, { error: 'message is required', message } satisfies RegionsActionData);
  }
  return redirect(`/regions?echoed=${encodeURIComponent(message)}`);
}

export default function RegionsRoute({
  data,
  actionData,
}: PageProps<RegionsLoaderData, RegionsActionData>) {
  return (
    <RegionsPage
      bannerText={`echo=${data?.echoed ?? ''}`}
      message={actionData?.message ?? ''}
      error={actionData?.error ?? ''}
    />
  );
}

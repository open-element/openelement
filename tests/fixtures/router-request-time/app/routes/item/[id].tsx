import { fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';
import ItemPage from '../../components/page-item.tsx';

interface ItemLoaderData {
  id: string;
  noted: string | null;
}

interface ItemActionData {
  error: string;
  note: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — item' };

export function loader(ctx: LoaderContext): ItemLoaderData {
  return {
    id: ctx.params.id ?? '',
    noted: ctx.searchParams.get('noted'),
  };
}

export async function action(ctx: ActionContext) {
  const form = await ctx.formData();
  const note = String(form.get('note') ?? '').trim();
  if (!note) {
    return fail(422, { error: 'note is required', note } satisfies ItemActionData);
  }
  return redirect(
    `/item/${encodeURIComponent(ctx.params.id ?? '')}?noted=${encodeURIComponent(note)}`,
  );
}

export default function ItemRoute({
  data,
  actionData,
}: PageProps<ItemLoaderData, ItemActionData>) {
  return (
    <ItemPage
      idText={`id=${data?.id ?? ''}`}
      note={actionData?.note ?? ''}
      notedText={`noted=${data?.noted ?? ''}`}
      error={actionData?.error ?? ''}
    />
  );
}

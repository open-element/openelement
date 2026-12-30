/**
 * /item/:id — request-time param route (#556).
 */
import {
  fail,
  redirect,
  type OpenElementActionFailure,
  type PageProps,
} from '@openelement/router';
import '../../components/page-item.tsx';

interface ItemActionData {
  error?: string;
  note?: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — item' };

export function loader(ctx: { params: Record<string, string>; request: Request }) {
  return {
    id: ctx.params.id ?? '',
    noted: new URL(ctx.request.url).searchParams.get('noted') ?? '',
  };
}

export function action(ctx: {
  params: Record<string, string>;
  formData: FormData;
}): OpenElementActionFailure<ItemActionData> {
  const note = String(ctx.formData.get('note') ?? '').trim();
  if (!note) {
    return fail(422, { error: 'note is required', note } satisfies ItemActionData);
  }
  throw redirect(`/item/${encodeURIComponent(ctx.params.id)}?noted=${encodeURIComponent(note)}`);
}

export default function ItemRoute({
  data,
  actionData,
}: PageProps<typeof loader, typeof action>) {
  const action = actionData as ItemActionData | undefined;
  const idText = `id=${data!.id}`;
  const note = action?.note ?? '';
  const notedText = `noted=${data!.noted}`;
  const hasError = action?.error ? 1 : 0;
  return (
    <item-id idText={idText} note={note} notedText={notedText} hasError={hasError}></item-id>
  );
}

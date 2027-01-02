import { fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';
import GuestbookPage from '../components/page-guestbook.tsx';

interface GuestbookLoaderData {
  posted: string | null;
}

interface GuestbookActionData {
  error: string;
  note: string;
}

export const head = { title: 'request-time fixture — guestbook (hybrid)' };

export function loader(ctx: LoaderContext): GuestbookLoaderData {
  return { posted: ctx.searchParams.get('posted') };
}

export async function action(ctx: ActionContext) {
  const form = await ctx.formData();
  const note = String(form.get('note') ?? '').trim();
  if (!note) {
    return fail(422, { error: 'note is required', note } satisfies GuestbookActionData);
  }
  return redirect(`/guestbook?posted=${encodeURIComponent(note)}`);
}

export default function GuestbookRoute({
  data,
  actionData,
}: PageProps<GuestbookLoaderData, GuestbookActionData>) {
  return (
    <GuestbookPage
      noteText={actionData?.note ?? ''}
      echoText={`echo=${data?.posted ?? ''}`}
      error={actionData?.error ?? ''}
    />
  );
}

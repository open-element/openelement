/**
 * /guestbook — HYBRID page (ADR-0120 amendment): no render export, so the GET
 * is prerendered at build time while the action POST is dispatched at request
 * time. - empty submission -> fail(422) re-render; valid -> PRG redirect;
 * named action 'ghost' -> notFound from an action.
 */
import {
  fail,
  notFound,
  redirect,
  type OpenElementActionFailure,
  type PageProps,
} from '@openelement/router';
import '../components/page-guestbook.tsx';

interface GuestbookActionData {
  error?: string;
  note?: string;
}

export const head = { title: 'request-time fixture — guestbook (hybrid)' };

export function loader(ctx: { request: Request }) {
  return { posted: new URL(ctx.request.url).searchParams.get('posted') ?? '' };
}

export const actions = {
  default(ctx: { formData: FormData }): OpenElementActionFailure<GuestbookActionData> {
    const note = String(ctx.formData.get('note') ?? '').trim();
    if (!note) {
      return fail(422, { error: 'note is required', note } satisfies GuestbookActionData);
    }
    throw redirect(`/guestbook?posted=${encodeURIComponent(note)}`);
  },
  ghost(): never {
    notFound('this guest is gone');
  },
};

export default function GuestbookRoute({
  data,
  actionData,
}: PageProps<typeof loader, typeof actions>) {
  const action = actionData as GuestbookActionData | undefined;
  const noteText = action?.note ?? '';
  const echoText = `echo=${data!.posted}`;
  const hasError = action?.error ? 1 : 0;
  return (
    <guestbook-page noteText={noteText} echoText={echoText} hasError={hasError}></guestbook-page>
  );
}

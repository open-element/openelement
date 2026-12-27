/**
 * /notes/:id/edit — DYNAMIC edit page: loader reads the note; POST validates,
 * updates the store and PRG-redirects back to the detail page (?updated=1).
 */
import {
  fail,
  notFound,
  redirect,
  type OpenElementActionFailure,
  type PageProps,
} from '@openelement/router';
import '../../../components/page-note-edit.tsx';
import { exposeActionCount, type Note, noteStore } from '../../../store.ts';
import { MIN_TITLE_LENGTH } from '../new.tsx';

interface EditData {
  note: Note;
}

interface EditActionData {
  error?: string;
  title?: string;
}

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — edit note' };

export function loader(ctx: {
  params: Record<string, string>;
  responseHeaders: Headers;
}): EditData {
  exposeActionCount(ctx.responseHeaders);
  const note = noteStore.get(ctx.params.id ?? '');
  if (!note) notFound(`note not found: ${ctx.params.id ?? ''}`);
  return { note };
}

export function action(ctx: {
  params: Record<string, string>;
  formData: FormData;
  responseHeaders: Headers;
}): OpenElementActionFailure<EditActionData> {
  const intent = String(ctx.formData.get('intent') ?? '');
  noteStore.recordAction(intent);
  const id = ctx.params.id ?? '';
  const title = String(ctx.formData.get('title') ?? '').trim();
  const body = String(ctx.formData.get('body') ?? '').trim();
  if (title.length < MIN_TITLE_LENGTH) {
    return fail(
      422,
      {
        error: `title must be at least ${MIN_TITLE_LENGTH} characters`,
        title,
      } satisfies EditActionData,
    );
  }
  if (!noteStore.get(id)) notFound(`note not found: ${id}`);
  exposeActionCount(ctx.responseHeaders);
  noteStore.update(id, title, body);
  throw redirect(`/notes/${id}?updated=1`);
}

export default function EditNoteRoute({
  data,
  actionData,
}: PageProps<typeof loader, typeof action>) {
  const action = actionData as EditActionData | undefined;
  const titleText = action?.title ?? data!.note.title;
  const bodyText = data!.note.body;
  const hasError = action?.error ? 1 : 0;
  return <notes-id-edit titleText={titleText} bodyText={bodyText} hasError={hasError}></notes-id-edit>;
}

/**
 * /notes/:id/edit — DYNAMIC edit page: loader reads the note; POST validates,
 * updates the store and PRG-redirects back to the detail page (?updated=1).
 */
import {
  Form,
  fail,
  redirect,
  type ActionContext,
  type LoaderContext,
  type PageProps,
} from '@openelement/router';
import { missingNoteResponse } from '../../../not-found-response.ts';
import { MIN_TITLE_LENGTH, type Note, noteStore } from '../../../store.ts';

interface EditData {
  note: Note;
}

interface EditActionData {
  error?: string;
  title?: string;
  body?: string;
}

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — edit note' };

export function loader(ctx: LoaderContext): EditData | Response {
  const id = ctx.params.id ?? '';
  const note = noteStore.get(id);
  if (!note) return missingNoteResponse(`note not found: ${id}`);
  return { note };
}

export async function action(ctx: ActionContext) {
  const formData = await ctx.formData();
  const intent = String(formData.get('intent') ?? '');
  noteStore.recordAction(intent);
  const id = ctx.params.id ?? '';
  const title = String(formData.get('title') ?? '').trim();
  const body = String(formData.get('body') ?? '').trim();
  if (title.length < MIN_TITLE_LENGTH) {
    return fail(422, {
      error: `title must be at least ${MIN_TITLE_LENGTH} characters`,
      title,
      body,
    } satisfies EditActionData);
  }
  if (!noteStore.get(id)) return missingNoteResponse(`note not found: ${id}`);
  noteStore.update(id, title, body);
  return redirect(`/notes/${id}?updated=1`);
}

export default function EditNoteRoute({ data, actionData }: PageProps<EditData, EditActionData>) {
  const note = data!.note;
  const titleText = actionData?.title ?? note.title;
  const bodyText = actionData?.body ?? note.body;
  const hasError = actionData?.error ? 1 : 0;
  return (
    <main>
      <h1>edit note</h1>
      <Form enhance id='edit-form' action={`/notes/${note.id}/edit`} method='post'>
        <input id='title' name='title' type='text' required value={titleText} />
        <textarea id='body' name='body'>{bodyText}</textarea>
        <button id='submit' type='submit' name='intent' value='update'>
          Update
        </button>
      </Form>
      {hasError > 0 ? (
        <p id='error' role='alert'>
          title must be at least 3 characters
        </p>
      ) : (
        <span data-error='none'></span>
      )}
    </main>
  );
}

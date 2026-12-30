/**
 * /notes/new — DYNAMIC create form exercising the ADR-0120 action protocol:
 * - native `required` blocks empty submissions before any action invocation;
 * - title trimmed shorter than 3 chars -> fail(422) re-render with the error
 *   visible and the submitted title echoed back into the field;
 * - valid submission -> store.add -> redirect('/notes/<id>?created=1') (PRG).
 */
import {
  fail,
  redirect,
  type OpenElementActionFailure,
  type PageProps,
} from '@openelement/router';
import '../../components/page-note-new.tsx';
import { exposeActionCount, noteStore } from '../../store.ts';

export const MIN_TITLE_LENGTH = 3;

interface NewActionData {
  error?: string;
  title?: string;
}

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — new note' };

export const actions = {
  default(ctx: {
    formData: FormData;
    responseHeaders: Headers;
  }): OpenElementActionFailure<NewActionData> {
    const intent = String(ctx.formData.get('intent') ?? '');
    noteStore.recordAction(intent);
    const title = String(ctx.formData.get('title') ?? '').trim();
    const body = String(ctx.formData.get('body') ?? '').trim();
    if (title.length < MIN_TITLE_LENGTH) {
      return fail(
        422,
        {
          error: `title must be at least ${MIN_TITLE_LENGTH} characters`,
          title,
        } satisfies NewActionData,
      );
    }
    // The redirect exit never re-runs the loader: the action itself exposes the
    // incremented counter on the 303 response.
    exposeActionCount(ctx.responseHeaders);
    const note = noteStore.add(title, body);
    throw redirect(`/notes/${note.id}?created=1`);
  },

  /**
   * Named action reached through the submitter's formaction='?/feature'
   * override (#1339): the enhanced client resolves the submitter's formAction
   * IDL and posts there; the native path posts to the formaction URL directly.
   */
  feature(ctx: { formData: FormData; responseHeaders: Headers }): never {
    const intent = String(ctx.formData.get('intent') ?? '');
    noteStore.recordAction(intent);
    const title = String(ctx.formData.get('title') ?? '').trim();
    const body = String(ctx.formData.get('body') ?? '').trim();
    exposeActionCount(ctx.responseHeaders);
    const note = noteStore.add(title || 'untitled', body);
    throw redirect(`/notes/${note.id}?created=1&via=feature`);
  },
};

export function loader(ctx: { responseHeaders: Headers }): void {
  exposeActionCount(ctx.responseHeaders);
}

export default function NewNoteRoute({
  actionData,
}: PageProps<typeof loader, typeof actions>) {
  const action = actionData as NewActionData | undefined;
  const titleText = action?.title ?? '';
  const hasError = action?.error ? 1 : 0;
  const intentText = `intent=${noteStore.lastIntent()}`;
  return (
    <notes-new titleText={titleText} hasError={hasError} intentText={intentText}></notes-new>
  );
}

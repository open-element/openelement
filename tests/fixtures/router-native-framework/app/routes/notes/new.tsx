/**
 * /notes/new — DYNAMIC create form exercising the clean-slate action protocol:
 * - native `required` blocks empty submissions before any action invocation;
 * - title trimmed shorter than 3 chars -> fail(422) re-render with the error
 *   visible and the submitted title/body echoed back into the fields;
 * - valid submission -> store.add -> redirect('/notes/<id>?created=1') (PRG).
 */
import {
  Form,
  fail,
  redirect,
  type ActionContext,
  type PageProps,
} from '@openelement/router';
import { MIN_TITLE_LENGTH, noteStore } from '../../store.ts';

interface NewActionData {
  error?: string;
  title?: string;
  body?: string;
}

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — new note' };

export async function action(ctx: ActionContext) {
  const formData = await ctx.formData();
  const intent = String(formData.get('intent') ?? '');
  noteStore.recordAction(intent);
  const title = String(formData.get('title') ?? '').trim();
  const body = String(formData.get('body') ?? '').trim();
  if (title.length < MIN_TITLE_LENGTH) {
    return fail(422, {
      error: `title must be at least ${MIN_TITLE_LENGTH} characters`,
      title,
      body,
    } satisfies NewActionData);
  }
  const note = noteStore.add(title, body);
  return redirect(`/notes/${note.id}?created=1`);
}

export default function NewNoteRoute({ actionData }: PageProps<unknown, NewActionData>) {
  const titleText = actionData?.title ?? '';
  const bodyText = actionData?.body ?? '';
  const hasError = actionData?.error ? 1 : 0;
  return (
    <main>
      <h1>new note</h1>
      <Form enhance id='note-form' action='/notes/new' method='post'>
        <input id='title' name='title' type='text' required value={titleText} />
        <textarea id='body' name='body'>{bodyText}</textarea>
        <button id='submit' type='submit' name='intent' value='create'>
          Create
        </button>
        <button
          id='feature'
          type='submit'
          name='intent'
          value='feature'
          formaction='/notes/feature'
        >
          Feature
        </button>
      </Form>
      {hasError > 0 ? (
        <p id='error' role='alert'>
          title must be at least 3 characters
        </p>
      ) : (
        <span data-error='none'></span>
      )}
      <p id='last-intent'>{`intent=${noteStore.lastIntent()}`}</p>
      <div id='draft-widget' data-oe-morph-ignore='note-draft'>
        <span id='draft-label'>draft widget</span>
      </div>
    </main>
  );
}

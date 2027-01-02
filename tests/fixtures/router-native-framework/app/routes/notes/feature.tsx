/**
 * /notes/feature — DYNAMIC route reached through the create form submitter's
 * formaction override. It is a real route with one clean-slate action, proving
 * the submitter override reaches the overridden route/action on both the
 * enhanced and the native no-JS path.
 */
import { redirect, type ActionContext } from '@openelement/router';
import { noteStore } from '../../store.ts';

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — feature note' };

export async function action(ctx: ActionContext) {
  const formData = await ctx.formData();
  const intent = String(formData.get('intent') ?? '');
  noteStore.recordAction(intent);
  const title = String(formData.get('title') ?? '').trim() || 'untitled';
  const body = String(formData.get('body') ?? '').trim();
  const note = noteStore.add(title, body);
  return redirect(`/notes/${note.id}?created=1&via=feature`);
}

export default function FeatureNoteRoute() {
  return (
    <main>
      <h1>feature note</h1>
      <p>Submit the Feature button to reach this action.</p>
    </main>
  );
}

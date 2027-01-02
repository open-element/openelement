/**
 * /client-capabilities — DYNAMIC capability-scoping page:
 * - default: no islands and no enhanced form -> zero JavaScript;
 * - mode=island: an interactive counter island only (no form enhancement);
 * - mode=late-form: a client-only island reveals a plain native form;
 * - mode=form: a server-rendered `<Form enhance>` with a 422 action.
 */
import {
  Form,
  fail,
  type ActionContext,
  type LoaderContext,
  type PageProps,
} from '@openelement/router';
import LateForm from '../components/late-form';
import NoteCounter from '../components/note-counter';
import { noteStore } from '../store.ts';

interface CapabilityActionData {
  message: string;
}

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — client capabilities' };

export function loader(ctx: LoaderContext): string | null {
  return ctx.searchParams.get('mode');
}

export async function action(ctx: ActionContext) {
  const formData = await ctx.formData();
  noteStore.recordAction(String(formData.get('intent') ?? 'form'));
  return fail(422, {
    message: 'Submitted through enhancement',
  } satisfies CapabilityActionData);
}

export default function ClientCapabilitiesRoute({
  data,
  actionData,
}: PageProps<string | null, CapabilityActionData>) {
  const mode = data ?? '';
  return (
    <main>
      <h1>Client capabilities</h1>
      {mode === 'island' ? <NoteCounter /> : null}
      {mode === 'late-form' ? <LateForm /> : null}
      {mode === 'form' ? (
        <Form enhance id='capability-form' method='post'>
          <button id='submit' type='submit'>
            Submit
          </button>
        </Form>
      ) : null}
      <p id='capability-status' role='status'>
        {actionData?.message ?? ''}
      </p>
    </main>
  );
}

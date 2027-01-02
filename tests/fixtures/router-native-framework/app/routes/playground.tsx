/**
 * /playground — DYNAMIC page hosting the enhancement-guard probes. All forms
 * are clean-slate `<Form enhance>` forms in light DOM; the page action answers
 * 422 so the enhanced same-origin form morphs in place.
 */
import { Form, fail, type ActionContext, type PageProps } from '@openelement/router';
import { noteStore } from '../store.ts';

interface PlaygroundActionData {
  message: string;
  plain: string;
}

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — playground' };

export async function action(ctx: ActionContext) {
  const formData = await ctx.formData();
  const intent = String(formData.get('intent') ?? 'plain');
  noteStore.recordAction(intent);
  return fail(422, {
    message: 'playground form updated',
    plain: String(formData.get('plain') ?? ''),
  } satisfies PlaygroundActionData);
}

export default function PlaygroundRoute({
  actionData,
}: PageProps<unknown, PlaygroundActionData>) {
  return (
    <main>
      <h1>playground</h1>
      <Form enhance id='plain-form' method='post' action='/playground'>
        <input id='plain-field' name='plain' type='text' value='z' />
        <button id='plain-submit' type='submit'>
          Plain enhanced submit
        </button>
      </Form>
      <Form enhance id='blank-form' method='post' target='_blank' action='/playground'>
        <input id='blank-field' name='blank' type='text' value='x' />
        <button id='blank-submit' type='submit'>
          New tab submit
        </button>
      </Form>
      <Form enhance id='cross-form' method='post' action='http://127.0.0.1:4399/sink'>
        <input id='cross-field' name='cross' type='text' value='y' />
        <button id='cross-submit' type='submit'>
          Cross-origin submit
        </button>
      </Form>
      <Form enhance id='get-form' method='get' action='/playground'>
        <input id='get-q' name='q' type='text' />
        <button id='get-submit' type='submit'>
          Search
        </button>
      </Form>
      <p id='playground-status' role='status'>
        {actionData?.message ?? ''}
      </p>
      <p id='playground-plain'>{`plain=${actionData?.plain ?? ''}`}</p>
      <a id='download-link' href='/notes' download>
        Download notes
      </a>
      <a id='frag-link' href='#frag-target'>
        Jump to fragment
      </a>
      <div id='frag-target'>fragment target</div>
    </main>
  );
}

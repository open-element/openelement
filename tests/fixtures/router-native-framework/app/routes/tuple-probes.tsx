/**
 * /tuple-probes — DYNAMIC probe page for the effective submission tuple
 * matrix: submitter overrides win over form attributes; the action records the
 * submission and PRG-redirects to ?sent=1.
 */
import { Form, redirect, type ActionContext } from '@openelement/router';
import { noteStore } from '../store.ts';

export const render = 'dynamic';
export const head = { title: 'app-flow-native fixture — tuple probes' };

export async function action(ctx: ActionContext) {
  const contentType = (ctx.request.headers.get('content-type') ?? '').toLowerCase();
  let intent = 'textplain';
  if (
    contentType.startsWith('application/x-www-form-urlencoded') ||
    contentType.startsWith('multipart/form-data')
  ) {
    const formData = await ctx.formData();
    intent = String(formData.get('intent') ?? '');
  }
  noteStore.recordAction(intent);
  return redirect('/tuple-probes?sent=1');
}

export default function TupleProbesRoute() {
  return (
    <main>
      <h1>tuple probes</h1>
      <Form enhance id='urlenc-form' method='post' action='/tuple-probes'>
        <input id='urlenc-title' name='title' type='text' value='hello world' />
        <input id='urlenc-tag' name='tag' type='text' value='a&b' />
        <button id='urlenc-submit' type='submit' name='intent' value='urlenc'>
          Urlencoded
        </button>
      </Form>
      <Form
        enhance
        id='multipart-form'
        method='post'
        enctype='multipart/form-data'
        action='/tuple-probes'
      >
        <input id='multipart-title' name='title' type='text' value='multi part' />
        <button id='multipart-submit' type='submit' name='intent' value='multipart'>
          Multipart
        </button>
      </Form>
      <Form enhance id='mo-form' method='post' action='/tuple-probes'>
        <input id='mo-title' name='title' type='text' value='via override' />
        <button
          id='mo-submit'
          type='submit'
          name='intent'
          value='mo'
          formenctype='multipart/form-data'
        >
          Multipart override
        </button>
      </Form>
      <Form
        enhance
        id='textplain-form'
        method='post'
        enctype='text/plain'
        action='/tuple-probes'
      >
        <input id='tp-title' name='title' type='text' value='plain text' />
        <button id='tp-submit' type='submit' name='intent' value='tp'>
          Text plain
        </button>
      </Form>
      <Form enhance id='post-get-form' method='post' action='/tuple-probes'>
        <input id='pg-q' name='q' type='text' value='via-get' />
        <button id='pg-submit' type='submit' formmethod='get'>
          Submitter GET
        </button>
      </Form>
      <Form enhance id='get-post-form' method='get' action='/tuple-probes'>
        <input id='gp-q' name='q' type='text' value='via-post' />
        <button id='gp-submit' type='submit' name='intent' value='gp' formmethod='post'>
          Submitter POST
        </button>
      </Form>
      <dialog id='probe-dialog'>
        <Form enhance id='dialog-form' method='dialog'>
          <input id='dlg-field' name='dlg' type='text' value='d' />
          <button id='dialog-submit' type='submit'>
            Close dialog
          </button>
        </Form>
      </dialog>
      <Form enhance id='target-form' method='post' action='/tuple-probes'>
        <input id='to-field' name='to' type='text' value='t' />
        <button id='to-submit' type='submit' formtarget='_blank'>
          New tab via formtarget
        </button>
      </Form>
      <Form enhance id='nl-form' method='post' action='/tuple-probes'>
        <textarea id='nl-note' name='note'></textarea>
        <button id='nl-submit' type='submit' name='intent' value='nl'>
          Newlines
        </button>
      </Form>
    </main>
  );
}

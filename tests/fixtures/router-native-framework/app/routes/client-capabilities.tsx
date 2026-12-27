import { fail, type PageProps } from '@openelement/router';

export const render = 'dynamic';

export function loader({ request }: { request: Request }) {
  return new URL(request.url).searchParams.get('mode');
}

export function action() {
  return fail(422, { message: 'Submitted through enhancement' });
}

export default function ClientCapabilities(props: PageProps<typeof loader, typeof action>) {
  return (
    <main>
      <h1>Client capabilities</h1>
      {props.data === 'island' ? <note-counter></note-counter> : <span hidden></span>}
      {props.data === 'late-form' ? <late-form></late-form> : <span hidden></span>}
      {props.data === 'form' ? (
        <form method="post" data-open-enhance>
          <button type="submit">Submit</button>
        </form>
      ) : (
        <span hidden></span>
      )}
      <p role="status">
        {props.actionData ? 'Submitted through enhancement' : ''}
      </p>
    </main>
  );
}

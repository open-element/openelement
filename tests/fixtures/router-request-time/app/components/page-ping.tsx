import { Form } from '@openelement/router';

interface PingPageProps {
  movedText: string;
  error: string;
}

export default function PingPage(props: PingPageProps) {
  return (
    <main>
      <h1>ping page</h1>
      <p id="moved">{props.movedText}</p>
      {props.error
        ? <p id="intent-error" role="alert">{props.error}</p>
        : <span data-error="none"></span>}
      <Form enhance action="/ping" method="post" id="ping-form">
        <button id="ping" type="submit" name="intent" value="ping">
          Ping
        </button>
        <button id="raw" type="submit" name="intent" value="raw">
          Raw
        </button>
        <button id="mv307" type="submit" name="intent" value="mv307">
          Move 307
        </button>
      </Form>
      <Form enhance action="/form" method="post" id="to-form-form">
        <button id="to-form" type="submit">
          Send to /form
        </button>
      </Form>
    </main>
  );
}

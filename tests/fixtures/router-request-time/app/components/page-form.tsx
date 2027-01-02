import { Form } from '@openelement/router';
import LiveCounter from './live-counter.tsx';

interface FormPageProps {
  message: string;
  echoText: string;
  error: string;
}

export default function FormPage(props: FormPageProps) {
  return (
    <main>
      <h1>request-time form</h1>
      <Form enhance action="/form" method="post" id="form">
        <label for="message">Message</label>
        <input id="message" name="message" type="text" value={props.message} />
        <button id="submit" type="submit">
          Send
        </button>
      </Form>
      {props.error
        ? <p id="error" role="alert">{props.error}</p>
        : <span data-error="none"></span>}
      <p id="echo">{props.echoText}</p>
      <div id="preserved-widget" data-oe-morph-ignore="keep">
        <details id="preserved-details">
          <summary>keep me</summary>
          secret
        </details>
        <input id="preserved-input" name="preserved" type="text" />
      </div>
      <LiveCounter />
    </main>
  );
}

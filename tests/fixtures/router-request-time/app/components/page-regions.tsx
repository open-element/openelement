import { Form } from '@openelement/router';
import LiveCounter from './live-counter.tsx';

interface RegionsPageProps {
  bannerText: string;
  message: string;
  error: string;
}

export default function RegionsPage(props: RegionsPageProps) {
  return (
    <main>
      <h1>morph preservation</h1>
      <p id="banner">{props.bannerText}</p>
      <Form enhance action="/regions" method="post" id="regions-form">
        <label for="message">Message</label>
        <input id="message" name="message" type="text" value={props.message} />
        <button id="submit" type="submit">
          Send
        </button>
      </Form>
      {props.error
        ? <p id="error" role="alert">{props.error}</p>
        : <span data-error="none"></span>}
      <div id="preserved" data-oe-morph-ignore="keep">
        <details id="preserved-details">
          <summary>keep me</summary>
          secret
        </details>
      </div>
      <LiveCounter />
    </main>
  );
}

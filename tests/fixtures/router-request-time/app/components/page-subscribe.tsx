import { Form } from '@openelement/router';

interface SubscribePageProps {
  email: string;
  welcomeText: string;
  error: string;
}

export default function SubscribePage(props: SubscribePageProps) {
  return (
    <main>
      <h1>subscribe with valibot</h1>
      <Form enhance action="/subscribe" method="post" id="subscribe-form">
        <label for="email">Email</label>
        <input id="email" name="email" type="text" value={props.email} />
        <button id="subscribe" type="submit">
          Subscribe
        </button>
      </Form>
      {props.error
        ? <p id="error" role="alert">{props.error}</p>
        : <span data-error="none"></span>}
      <p id="welcome">{props.welcomeText}</p>
    </main>
  );
}

import { Form } from '@openelement/router';

interface RegisterPageProps {
  email: string;
  welcomeText: string;
  error: string;
}

export default function RegisterPage(props: RegisterPageProps) {
  return (
    <main>
      <h1>register with zod</h1>
      <Form enhance action="/register" method="post" id="register-form">
        <label for="email">Email</label>
        <input id="email" name="email" type="text" value={props.email} />
        <button id="register" type="submit">
          Register
        </button>
      </Form>
      {props.error
        ? <p id="error" role="alert">{props.error}</p>
        : <span data-error="none"></span>}
      <p id="welcome">{props.welcomeText}</p>
    </main>
  );
}

import { Form } from '@openelement/router';

interface GuestbookPageProps {
  noteText: string;
  echoText: string;
  error: string;
}

export default function GuestbookPage(props: GuestbookPageProps) {
  return (
    <main>
      <h1 id="guestbook-marker">hybrid guestbook</h1>
      <Form enhance action="/guestbook" method="post" id="guestbook-form">
        <label for="note">Note</label>
        <input id="note" name="note" type="text" value={props.noteText} />
        <button id="submit" type="submit">
          Sign
        </button>
      </Form>
      {props.error
        ? <p id="error" role="alert">{props.error}</p>
        : <span data-error="none"></span>}
      <p id="echo">{props.echoText}</p>
    </main>
  );
}

import { Form } from '@openelement/router';

interface ItemPageProps {
  idText: string;
  note: string;
  notedText: string;
  error: string;
}

export default function ItemPage(props: ItemPageProps) {
  return (
    <main>
      <h1>request-time item</h1>
      <p id="item-id">{props.idText}</p>
      <Form enhance method="post" id="item-form">
        <label for="note">Note</label>
        <input id="note" name="note" type="text" value={props.note} />
        <button id="submit" type="submit">
          Save
        </button>
      </Form>
      {props.error
        ? <p id="error" role="alert">{props.error}</p>
        : <span data-error="none"></span>}
      <p id="noted">{props.notedText}</p>
    </main>
  );
}

import { Form } from '@openelement/router';

export default function SharedPage() {
  return (
    <main>
      <h1>shared component form</h1>
      <Form enhance action="/form" method="post" id="shared-form">
        <button id="shared-submit" type="submit">
          Shared submit
        </button>
      </Form>
    </main>
  );
}

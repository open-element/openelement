import { signal } from '@openelement/element';

export default function LateForm() {
  const visible = signal(false);

  return (
    <template shadowrootmode='open'>
      <section>
        <button type='button' onClick={() => (visible.value = true)}>
          Reveal form
        </button>
        {visible.value ? (
          <form method='post' action='/client-capabilities?mode=late-form'>
            <button id='late-submit' type='submit'>
              Submit late form
            </button>
          </form>
        ) : null}
      </section>
    </template>
  );
}

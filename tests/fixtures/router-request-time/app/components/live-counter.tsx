import { onConnect, signal } from '@openelement/element';

export default function LiveCounter() {
  const count = signal(0);
  onConnect(({ host }) => {
    host.setAttribute('data-counter-ready', '1');
  });
  return (
    <template shadowrootmode="open">
      <div class="counter-row">
        <button id="increment" type="button" aria-label="Increment count" onClick={() => (count.value = count.value + 1)}>
          +
        </button>
        <span id="count" aria-live="polite">
          {count.value}
        </span>
      </div>
    </template>
  );
}

import { signal } from '@openelement/element';

export default function DeferredCounter() {
  const count = signal(0);

  return (
    <template shadowrootmode='open'>
      <button type='button' onClick={() => (count.value = count.value + 1)}>
        Deferred count: {count.value}
      </button>
    </template>
  );
}

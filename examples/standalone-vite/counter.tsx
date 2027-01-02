import { signal } from '@openelement/element';

export default function Counter() {
  const count = signal(0);
  return (
    <template shadowrootmode='open'>
      <button
        type='button'
        title={count.value}
        onClick={() => {
          count.value = count.value + 1;
        }}
      >
        {`Count: ${count.value}`}
      </button>
    </template>
  );
}

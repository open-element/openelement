import { signal } from '@openelement/element';

function defineIslandConfig<T>(config: T): T {
  return config;
}

export const openElement = defineIslandConfig({
  tag: 'proof-counter',
  hydrate: 'only',
  root: 'shadow',
});

export default function Counter() {
  const count = signal(0);

  return (
    <button
      type='button'
      title={count.value}
      onClick={() => {
        count.value = count.value + 1;
      }}
    >
      {`Count: ${count.value}`}
    </button>
  );
}

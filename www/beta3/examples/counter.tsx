import { defineElement, signal } from '@openelement/element';

function Counter() {
  const count = signal(0);
  return (
    <button type='button' onClick={() => count.value++}>
      {count.value}
    </button>
  );
}

export default defineElement(Counter, { tag: 'my-counter' });

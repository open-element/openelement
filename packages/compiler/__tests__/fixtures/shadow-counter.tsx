import { ref, signal } from '@openelement/element';
import './shadow-counter.css';

export default function ShadowCounter({ label = 'Count' }: { label?: string }) {
  const count = signal(0);
  const inc = ref<HTMLButtonElement>();

  return (
    <template shadowrootmode='open' shadowrootdelegatesfocus>
      <button type='button' class='dec' aria-label='Decrease' onClick={() => count.value--}>
        -
      </button>
      <output aria-label={label}>{count.value}</output>
      <button
        ref={inc}
        type='button'
        class='inc'
        aria-label='Increase'
        onClick={() => count.value++}
      >
        +
      </button>
      <slot name='footer'></slot>
    </template>
  );
}

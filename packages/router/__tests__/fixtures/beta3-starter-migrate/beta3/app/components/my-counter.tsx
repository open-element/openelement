import { signal } from '@openelement/element';

export const openElement = {
  hydrate: 'idle',
  root: 'shadow',
  styles: ['./my-counter.css'],
};

export default function MyCounter() {
  const count = signal(0);

  return (
    <div class='inline-flex min-h-11 items-center gap-2'>
      <button
        type='button'
        class='counter-step'
        aria-label='Decrease count (-)'
        onClick={() => count.value--}
      >
        -
      </button>
      <span
        id='count'
        aria-live='polite'
        class='min-w-[2ch] text-center text-xl font-semibold tabular-nums'
      >
        {count.value}
      </span>
      <button
        type='button'
        class='counter-step'
        id='increment'
        aria-label='Increase count (+)'
        onClick={() => count.value++}
      >
        +
      </button>
      <button
        type='button'
        aria-label='Reset count'
        disabled={count.value === 0}
        onClick={() => {
          count.value = 0;
        }}
      >
        Reset
      </button>
    </div>
  );
}

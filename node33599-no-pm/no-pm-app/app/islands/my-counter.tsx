import { defineIslandConfig } from '@openelement/router';
import { signal } from '@openelement/element';

export const openElement = defineIslandConfig({
  hydrate: 'idle',
  ssr: true,
  dsd: true,
  root: 'shadow',
  styles: ['./my-counter.css'],
});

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
        class='min-h-11 min-w-11 cursor-pointer rounded-(--radius-l) border border-solid border-brand bg-transparent px-2 font-sans text-sm text-brand enabled:hover:bg-brand-soft disabled:cursor-not-allowed disabled:border-line disabled:text-ink-soft'
        aria-label='Reset count'
        disabled={count.value === 0}
        onClick={({ currentTarget: reset }: Event) => {
          count.value = 0;
          (reset as HTMLElement).parentElement
            ?.querySelector<HTMLButtonElement>('#increment')
            ?.focus();
        }}
      >
        Reset
      </button>
    </div>
  );
}

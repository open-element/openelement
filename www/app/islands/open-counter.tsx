/**
 * open-counter — the homepage's live island, and the source of the hero sample.
 *
 * The component is the demo AND the sample: site-content-data.ts extracts the
 * `#home-sample` marked excerpt below and compiles it with the site's one Shiki
 * pipeline, so the page can never show code the island does not run. It
 * showcases both `@openelement/element` (`signal`, `computed`, `ref`) and
 * `@openelement/router` (`defineIslandConfig`) with declarative focus return
 * when Reset disables itself at zero.
 */

type CounterProps = { label: string; reset: string; increment: string };

// #home-sample:start
import { computed, signal } from '@openelement/element';
import { ref } from '@openelement/element/lifecycle';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'open-counter',
  root: 'shadow',
  hydrate: 'visible',
  ssr: true,
  properties: {
    label: { default: 'Count:' },
    reset: { default: 'Reset' },
    increment: { default: 'Increment count, currently' },
  },
});

export default function OpenCounter(props: CounterProps) {
  const count = signal(0);
  const incBtn = ref<HTMLButtonElement>();
  const text = computed(() => `${props.label} ${count.value}`);

  return (
    <div part='demo'>
      <button
        ref={incBtn}
        type='button'
        part='button'
        aria-label={`${props.increment} ${count.value}`}
        onClick={() => count.value++}
      >
        {text.value}
      </button>
      <button
        type='button'
        part='reset'
        disabled={count.value === 0}
        onClick={() => {
          count.value = 0;
          incBtn.current?.focus();
        }}
      >
        {props.reset}
      </button>
      <output aria-live='polite' class='sr-only'>
        {text.value}
      </output>
    </div>
  );
}
// #home-sample:end

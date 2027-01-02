import { effect, signal } from '@openelement/element';

export default function LiveTimer() {
  const elapsed = signal('0.0');
  const paused = signal(false);
  const hidden = signal(false);

  effect(() => {
    const syncVisibility = () => {
      hidden.value = document.hidden;
    };
    syncVisibility();
    document.addEventListener('visibilitychange', syncVisibility);
    return () => document.removeEventListener('visibilitychange', syncVisibility);
  });

  effect(() => {
    if (paused.value || hidden.value) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const delay = reduced ? 1000 : 100;
    const id = setInterval(() => {
      elapsed.value = (performance.now() / 1000).toFixed(1);
    }, delay);
    return () => clearInterval(id);
  });

  return (
    <div class='inline-flex flex-wrap items-center gap-2'>
      <div
        role='timer'
        aria-label='Time elapsed on this page'
        aria-live='off'
        class='text-[0.9rem] leading-[2.75rem] text-ink-soft'
      >
        <span class='me-1 text-2xl font-semibold tabular-nums text-brand'>{elapsed.value}</span>{' '}
        seconds on this page
      </div>
      <button
        type='button'
        class='min-h-11 min-w-11 cursor-pointer rounded-(--radius-l) border border-solid border-brand bg-transparent px-3 font-sans text-sm text-brand hover:bg-brand-soft'
        onClick={() => {
          paused.value = !paused.value;
        }}
      >
        {paused.value ? 'Resume' : 'Pause'}
      </button>
    </div>
  );
}

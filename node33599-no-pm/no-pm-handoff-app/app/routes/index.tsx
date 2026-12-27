export default function HomePage() {
  return (
    <div class='page-content'>
      <div>
        <h1 class='headline'>Rendered before JavaScript arrives</h1>
        <p class='mt-6 max-w-[44ch] text-lg text-ink-soft'>
          Edit <code class='font-mono text-brand'>app/routes/index.tsx</code> to change this
          heading. Save the file to see it update in development.
        </p>
        <a class='action' href='https://openelement.org/guide/getting-started/'>
          Build your first route
          <svg width='16' height='16' viewBox='0 0 16 16' aria-hidden='true'>
            <path d='M2 8h11m-5-5 5 5-5 5' fill='none' stroke='currentColor' stroke-width='1.7' />
          </svg>
        </a>
      </div>

      <section
        class='rounded-(--radius-l) border border-line bg-surface px-5 sm:px-7'
        aria-label='Island examples'
      >
        <div class='py-6'>
          <div class='flex flex-wrap items-baseline justify-between gap-2'>
            <h2 class='text-lg font-semibold'>Interactive island</h2>
            <code class='text-xs text-ink-soft'>app/islands/my-counter.tsx</code>
          </div>
          <p class='mt-2 text-ink-soft'>
            HTML sets the initial count. Try the buttons once JavaScript loads.
          </p>
          <div class='mt-4 flex flex-wrap items-center gap-2 sm:gap-4'>
            <span class='font-mono text-sm'>Count</span>
            <my-counter></my-counter>
          </div>
        </div>
        <div class='border-t border-line py-6'>
          <div class='flex flex-wrap items-baseline justify-between gap-2'>
            <h2 class='text-lg font-semibold'>Client-only timer</h2>
            <code class='text-xs text-ink-soft'>app/islands/live-timer.tsx</code>
          </div>
          <p class='mt-2 text-ink-soft'>The browser measures time since the page began loading.</p>
          <div class='mt-4 min-h-11'>
            <live-timer></live-timer>
            <noscript>Enable JavaScript to start the timer.</noscript>
            <span class='timer-note'>
              Waiting for JavaScript. If needed, check for blocked scripts and reload.
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}

export const head = {
  title: 'Rendered before JavaScript arrives',
  description: 'Edit the home page and build your first route with openElement.',
};

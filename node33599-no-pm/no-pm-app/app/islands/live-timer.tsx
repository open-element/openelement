import { defineIslandConfig } from '@openelement/router';
import { signal } from '@openelement/element';
import { onConnect } from '@openelement/element';

export const openElement = defineIslandConfig({
  hydrate: 'only',
  ssr: false,
  dsd: false,
  root: 'shadow',
  styles: ['./live-timer.css'],
});

export default function LiveTimer() {
  const elapsed = signal('0.0');

  onConnect(() => {
    const interval = globalThis.setInterval(() => {
      elapsed.value = (globalThis.performance.now() / 1000).toFixed(1);
    }, 100);
    return () => globalThis.clearInterval(interval);
  });

  return (
    <div role='timer'>
      <span id='elapsed'>{elapsed.value}</span> seconds on this page
    </div>
  );
}

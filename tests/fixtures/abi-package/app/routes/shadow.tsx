import { definePage } from '@openelement/router';

/**
 * The consumer page hosting TWO independent instances of the shadow island that
 * composes the packaged `Badge` (client-only root: no SSR, no DSD template).
 */
export function Shadow() {
  return (
    <main class="shadow-home">
      <stock-shadow id="shadow-first"></stock-shadow>
      <stock-shadow id="shadow-second"></stock-shadow>
    </main>
  );
}

export default definePage(Shadow, { head: { title: 'stock shadow consumer' } });

import { definePage } from '@openelement/router';

/** The consumer page hosting the shadow island that composes the packaged `Badge`. */
export function Shadow() {
  return (
    <main class="shadow-home">
      <stock-shadow></stock-shadow>
    </main>
  );
}

export default definePage(Shadow, { head: { title: 'stock shadow consumer' } });

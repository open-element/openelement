import { defineIslandConfig, definePage } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'stock-home', root: 'light' });

/** The consumer page hosts the island that composes the packaged component. */
export function Home() {
  return (
    <main class="home">
      <stock-card></stock-card>
    </main>
  );
}

export default definePage(Home, { head: { title: 'stock consumer' } });

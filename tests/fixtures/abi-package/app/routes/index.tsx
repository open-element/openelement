import { defineIslandConfig, definePage } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'stock-home', root: 'light' });

/**
 * The consumer page hosts the island that composes the packaged component, and
 * the non-composing local island whose authored sheet must keep its own delivery
 * (the I3 non-regression row): two independent sheets, two independent links.
 */
export function Home() {
  return (
    <main class="home">
      <stock-card></stock-card>
      <local-card></local-card>
    </main>
  );
}

export default definePage(Home, { head: { title: 'stock consumer' } });

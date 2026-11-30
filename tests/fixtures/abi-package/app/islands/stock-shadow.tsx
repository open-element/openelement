import { Badge } from '@acme/leaf-kit/badge';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ root: 'shadow', ssr: false });

/**
 * The stock consumer's SHADOW island root: it composes a DIFFERENT packaged
 * component (`Badge`, with its own declared `badge.css` sheet) inside a shadow
 * tree, and it is CLIENT-ONLY: a composing shadow island has no compiler-proven
 * SSR host producer (the island scan runs before the recipe facts exist), so
 * the shipped carrier for its sheet is the client-only style path — a real
 * module-graph import of the same content-addressed asset whose adapter the
 * shell adopts into the shadow root it creates. A document link could not reach
 * that content; an SSR DSD template does not exist for it.
 */
export default function StockShadow() {
  return (
    <div class="shadow-card">
      <Badge text="shadow" />
    </div>
  );
}

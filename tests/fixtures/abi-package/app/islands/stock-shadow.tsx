import { Badge } from '@acme/leaf-kit/badge';
import { signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  root: 'shadow',
  ssr: false,
  // The island's OWN authored sheet (client-only shadow: the compiler-emitted
  // import the shell adopts beside the composited package sheet).
  styles: ['./stock-shadow.css'],
});

/**
 * The stock consumer's SHADOW island root: it composes a DIFFERENT packaged
 * component (`Badge`, with its own declared `badge.css` sheet) inside a shadow
 * tree, and it is CLIENT-ONLY: a composing shadow island has no compiler-proven
 * SSR host producer (the island scan runs before the recipe facts exist), so
 * the shipped carrier for its sheet is the client-only style path — a real
 * module-graph import of the same content-addressed asset whose adapter is
 * adopted into the root the shell creates. The local signal is the in-place
 * update channel the I5 shadow lifecycle rows drive.
 */
export default function StockShadow() {
  const count = signal(0);
  return (
    <div class="shadow-card">
      <button id="badge-bump" type="button" onClick={() => (count.value = count.value + 1)}>
        bump
      </button>
      <Badge text={`shadow-${count.value}`} />
    </div>
  );
}

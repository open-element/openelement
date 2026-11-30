import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  root: 'light',
  ssr: true,
  styles: ['./local-card.css'],
});

/**
 * The stock consumer's NON-COMPOSING local island: it composes no package
 * component and declares only its OWN authored sheet. The package-sheet
 * delivery must leave this record (and its `@scope (local-card)` asset)
 * exactly as the pre-I3 pipeline produced it.
 */
export default function LocalCard() {
  return <p class="local">local</p>;
}

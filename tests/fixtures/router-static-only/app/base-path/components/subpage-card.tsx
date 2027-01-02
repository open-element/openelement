import { signal } from '@openelement/element';
import './subpage-card.css';
// Side-effect import: the nested island is defined whenever this component's
// client chunk evaluates, so the toggled <subpage-late> upgrades on insertion.
import './subpage-late.tsx';

/**
 * Nested shadow component on the base-path home page. Its shadow stylesheet
 * is copied verbatim and linked from its DSD template under the configured
 * base. The "Show generated child" button toggles a nested island host inside
 * the shadow tree.
 */
export default function SubpageCard() {
  const shown = signal(false);
  return (
    <template shadowrootmode="open">
      <section>
        <span class="subpage-card">carded</span>
        <button type="button" onClick={() => (shown.value = true)}>
          Show generated child
        </button>
        {shown.value ? <subpage-late></subpage-late> : null}
      </section>
    </template>
  );
}

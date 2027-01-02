/**
 * wc-open-light.tsx — OpenElement child appended to a third-party component light DOM.
 *
 * Live client island with an open shadow root; the seed hosts on the page
 * register it before third-party hosts create instances inside their shadow
 * trees or light DOM. `onConnect` keeps it in the live client delivery graph.
 */
import { onConnect } from '@openelement/element';

export default function WcOpenLight() {
  onConnect(() => {});
  return (
    <template shadowrootmode="open">
      <span id="open-light-ready">openElement child appended late</span>
    </template>
  );
}

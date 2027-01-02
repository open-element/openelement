/**
 * wc-open-child.tsx — OpenElement child nested inside a Lit host shadow root.
 *
 * Live client island with an open shadow root; the seed hosts on the page
 * register it before third-party hosts create instances inside their shadow
 * trees or light DOM. `onConnect` keeps it in the live client delivery graph.
 */
import { onConnect } from '@openelement/element';

export default function WcOpenChild() {
  onConnect(() => {});
  return (
    <template shadowrootmode="open">
      <span id="open-child-ready">openElement child inside Lit</span>
    </template>
  );
}

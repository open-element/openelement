/**
 * wc-open-fast.tsx — OpenElement child created inside a FAST component shadow root.
 *
 * Live client island with an open shadow root; the seed hosts on the page
 * register it before third-party hosts create instances inside their shadow
 * trees or light DOM. `onConnect` keeps it in the live client delivery graph.
 */
import { onConnect } from '@openelement/element';

export default function WcOpenFast() {
  onConnect(() => {});
  return (
    <template shadowrootmode="open">
      <span id="open-fast-ready">openElement child inside FAST</span>
    </template>
  );
}

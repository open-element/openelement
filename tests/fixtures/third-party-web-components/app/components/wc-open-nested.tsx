/**
 * wc-open-nested.tsx — OpenElement child created inside nested third-party shadow roots.
 *
 * Live client island with an open shadow root; the seed hosts on the page
 * register it before third-party hosts create instances inside their shadow
 * trees or light DOM. `onConnect` keeps it in the live client delivery graph.
 */
import { onConnect } from '@openelement/element';

export default function WcOpenNested() {
  onConnect(() => {});
  return (
    <template shadowrootmode="open">
      <span id="open-nested-ready">openElement child inside nested shadow roots</span>
    </template>
  );
}

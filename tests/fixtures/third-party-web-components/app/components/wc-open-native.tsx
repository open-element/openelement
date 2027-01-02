/**
 * wc-open-native.tsx — OpenElement child created inside a bare native custom element shadow root.
 *
 * Live client island with an open shadow root; the seed hosts on the page
 * register it before third-party hosts create instances inside their shadow
 * trees or light DOM. `onConnect` keeps it in the live client delivery graph.
 */
import { onConnect } from '@openelement/element';

export default function WcOpenNative() {
  onConnect(() => {});
  return (
    <template shadowrootmode="open">
      <span id="open-native-ready">openElement child inside a native element</span>
    </template>
  );
}

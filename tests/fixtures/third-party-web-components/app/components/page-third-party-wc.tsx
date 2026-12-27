/**
 * /third-party-wc page element (v0.44 compiled) — static page hosting the
 * wc-fixture island. The path-derived tag is 'third-party-wc'; the
 * page class is the route element itself (no separate content element).
 *
 * GENERATED lane (F16: class → function). The class had no `@property`, so this
 * page declares no property rows and its function body is pure markup.
 * `root: 'shadow'` reproduces the class lane's `shadow-open`, and `styles`
 * replaces `static styles = [wcPageStyles]` with the same sheet on the same one
 * style channel: the qualifier reads the fixture island THROUGH this page's
 * shadow root (`pierce('third-party-wc').shadowRoot`), so a light root would
 * move #wc-fixture out of the tree every browser probe walks.
 */
// A foreign component creates each of these compiled children inside its own
// shadow root (or appends it to its own light DOM) at runtime, so the page
// imports every capability explicitly to keep it reachable from the generated
// client delivery graph. They are the late-host corpus: none of them has a
// host in the SSR markup.
import '../components/wc-open-child.tsx';
import '../components/wc-open-fast.tsx';
import '../components/wc-open-stencil.tsx';
import '../components/wc-open-native.tsx';
import '../components/wc-open-light.tsx';
import '../components/wc-open-nested.tsx';
import '../components/wc-open-closed.tsx';
import '../components/wc-unused-late.tsx';

export const openElement = ({
  tag: 'third-party-wc',
  root: 'shadow',
  styles: ['./wc-page.css'],
});

export default function ThirdPartyWcPage() {
  return (
    <main>
      <h1>Third-party Web Components interop</h1>
      <wc-fixture></wc-fixture>
    </main>
  );
}

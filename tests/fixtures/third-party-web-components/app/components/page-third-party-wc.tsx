/**
 * /third-party-wc page — a static server component hosting the `wc-fixture`
 * shadow island. The hidden seed hosts load and register the openElement
 * islands that third-party components create inside their own shadow roots or
 * light DOM during client activation.
 */
import WcFixture from './wc-fixture.tsx';
import WcOpenChild from './wc-open-child.tsx';
import WcOpenFast from './wc-open-fast.tsx';
import WcOpenLight from './wc-open-light.tsx';
import WcOpenNative from './wc-open-native.tsx';
import WcOpenNested from './wc-open-nested.tsx';
import WcOpenStencil from './wc-open-stencil.tsx';

export default function PageThirdPartyWc() {
  return (
    <main>
      <h1>Third-party Web Components interop</h1>
      <WcFixture />
      <div hidden data-wc-island-seeds>
        <WcOpenChild hydrate="load" />
        <WcOpenFast hydrate="load" />
        <WcOpenLight hydrate="load" />
        <WcOpenNative hydrate="load" />
        <WcOpenNested hydrate="load" />
        <WcOpenStencil hydrate="load" />
      </div>
    </main>
  );
}

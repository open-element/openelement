/** @jsxImportSource @openelement/element */
// The page composes the fixture islands through their imported function
// components; the compiler lowers each live call site to its island SSR host
// (DSD for shadow roots) plus the client island tracker.
import InteropFixture from './interop-fixture.tsx';
import InteropGeneratedHost from './interop-generated-host.tsx';
import InteropGeneratedSsrCard from './interop-generated-ssr-card.tsx';

/**
 * / page component (static) — hosts the interop fixture islands.
 *
 * Static component: erased to server HTML with zero client JavaScript of its
 * own. The generated host is a live shadow-root island that now DSD SSR by
 * default (clean-slate has no `ssr` sidecar flag), while its four foreign
 * probe tags remain authored light children projected through native slots.
 * The typed shadow card receives the literal attributes plus one light child
 * projected by its own named slot.
 */
export default function InteropHomePage() {
  return (
    <div id='interop-page'>
      <InteropFixture />
      <InteropGeneratedHost id='generated-host'>
        <span id='generated-light-caption' slot='caption'>
          generated host caption
        </span>
        <interop-native-probe id='generated-native' value='native-child'>
          Native child
        </interop-native-probe>
        <interop-lit-probe id='generated-lit' value='lit-child'>
          Lit child
        </interop-lit-probe>
        <interop-fast-probe id='generated-fast' value='fast-child'>
          FAST child
        </interop-fast-probe>
        <interop-stencil-probe id='generated-stencil' disabled='true'>
          Stencil child
        </interop-stencil-probe>
      </InteropGeneratedHost>
      <InteropGeneratedSsrCard
        id='generated-ssr-host'
        title='a "b" <c>'
        note='<script>alert(1)</script>'
      >
        <span slot='x'>light & child</span>
      </InteropGeneratedSsrCard>
    </div>
  );
}

import GenLightProbe from '../components/gen-light-probe.tsx';
import LightProbeCard from '../components/light-probe-card.tsx';
import LightProbePageStyle from '../components/light-probe-page-style.tsx';
import LightProbeRuntimeCarrier from '../components/light-probe-runtime-carrier.tsx';
import OpenLightProbe from '../components/open-light-probe.tsx';
import ProbeShadowCard from '../components/probe-shadow-card.tsx';
import SemanticsProbe from '../components/semantics-probe.tsx';

/**
 * Static light-mode probe route at /sub/light-probe (#1148 / ADR-0142).
 *
 * The page is a server function page rendering document content; nested live
 * components are composed with JSX call sites so the SSR compiler tracks each
 * island in the page catalogue and emits its light/shadow delivery.
 */
export default function LightProbePage() {
  return (
    <main class="light-probe-page">
      <h1>Light-mode activation probe</h1>
      {/* The unrelated document element sharing the probe class name. */}
      <p class="probe-shared document-probe">document text</p>
      {/* `interaction` lets the spec hold and release the chunk; the loader
          queues the triggering click and replays it once after upgrade. */}
      <OpenLightProbe class="probe-host" hydrate="interaction" />
      {/* Two instances of ONE component type share one emitted stylesheet. */}
      <LightProbeCard count="1" />
      <LightProbeCard count="2" />
      {/* Shadow-root half: DSD template + marked shadow stylesheet link. */}
      <ProbeShadowCard />
      {/* CSS-semantics probe with a light-DOM slotted child. */}
      <SemanticsProbe>
        <span slot="label" class="probe-slot">
          slotted label
        </span>
      </SemanticsProbe>
      <p class="nested-target">light twin</p>
      {/* Document-scope @property registration probes. */}
      <span class="doc-ratio-default">doc ratio default</span>
      <span class="doc-ratio-invalid">doc ratio invalid</span>
      {/* Client-mounted light island with no SSR producer (hydrate="only"). */}
      <GenLightProbe hydrate="only" />
      {/* Hidden islands: a deferred visible-strategy host and the document
          stylesheet carrier rendered server-only (no island script fetched). */}
      <LightProbeRuntimeCarrier hydrate="visible" hidden />
      <LightProbePageStyle hydrate="none" hidden />
    </main>
  );
}

export const head = {
  title: 'Light-mode activation probe',
  description: 'Internal end-to-end probe for the compiled light-root rendering path.',
  canonical: 'https://fixture.example.test/sub/light-probe',
};

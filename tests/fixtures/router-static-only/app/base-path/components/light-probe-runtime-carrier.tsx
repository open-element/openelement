import { signal } from '@openelement/element';

/**
 * Hidden light-root island rendered on the light-probe page with
 * `hydrate="visible"`. It stays out of view, so it exercises the deferred
 * visible strategy without activating, while its tag still appears in the
 * route's island catalogue.
 */
interface LightProbeRuntimeCarrierProps {
  hidden?: boolean;
}

export default function LightProbeRuntimeCarrier(props: LightProbeRuntimeCarrierProps) {
  const ticks = signal(0);
  return (
    <span class="runtime-carrier" hidden={props.hidden} onClick={() => (ticks.value += 1)}>
      runtime carrier
    </span>
  );
}

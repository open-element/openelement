import { signal } from '@openelement/element';
import './open-light-probe.css';

/**
 * Light-root probe island (#1148 / ADR-0142 delayed-upgrade acceptance).
 *
 * The route mounts it with `hydrate="interaction"`: the host carries the SSR
 * markup and `data-oe-ssr`, and the island chunk is requested by the first
 * interaction. The interaction event is queued by the loader and replayed once
 * after the delayed upgrade, so a pre-upgrade click is conserved while node
 * identity, focus, selection and input values survive in place.
 *
 * `count` is attribute-backed (host `count` attribute seeds it); the rendered
 * value is a signal-driven text binding, so post-upgrade clicks update it.
 */
interface OpenLightProbeProps {
  class?: string;
  count?: number | string;
}

export default function OpenLightProbe(props: OpenLightProbeProps) {
  const count = signal(Number(props.count ?? 0));
  return (
    <div class="light-probe">
      <p class="probe-shared">probe text</p>
      <input type="text" class="probe-input" aria-label="Light probe input" />
      <button
        type="button"
        class="probe-button"
        onClick={() => {
          count.value += 1;
        }}
      >
        increment
      </button>
      <span class="probe-count">{count.value}</span>
    </div>
  );
}

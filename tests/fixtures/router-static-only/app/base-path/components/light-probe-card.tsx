import { ref } from '@openelement/element';
import './light-probe-card.css';

/**
 * Light-root card component used by the light-style delivery probe.
 *
 * Two top-level instances share ONE emitted Vite-processed stylesheet whose
 * link is declared in the document head. A third instance is rendered inside
 * `probe-shadow-card`'s shadow tree, where the document-head sheet does not
 * cross the shadow boundary (the platform behavior pinned by the specs).
 *
 * The `count` prop is attribute-backed: SSR writes `count="1"` on the host and
 * the client observes the `count` attribute to seed the prop before mount (the
 * host attribute arrives as a string, so the component converts it).
 */
interface LightProbeCardProps {
  count?: number | string;
}

export default function LightProbeCard(props: LightProbeCardProps) {
  const card = ref<HTMLElement>();
  const count = Number(props.count ?? 0);
  return (
    <article ref={card} class="probe-shared card-shell">
      <span class="card-mark">{count}</span>
    </article>
  );
}

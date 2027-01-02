import { signal } from '@openelement/element';
import './gen-light-probe.css';

/**
 * Generated (function) light-root island in the light-style probe fixture.
 *
 * A light root renders its markup in the document tree; its side-effect CSS
 * import is processed by Vite into a hashed document stylesheet declared in
 * the document head. The route mounts it with `hydrate="only"`, so the HTML
 * carries a plain host placeholder (no SSR content) and the client mounts the
 * article into the existing host box.
 */
export default function GenLightProbe() {
  const ticks = signal(0);
  return (
    <article class="gen-probe-child" onClick={() => (ticks.value += 1)}>
      generated light probe
    </article>
  );
}

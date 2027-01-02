import { ref } from '@openelement/element';
import './page-light-probe.css';

/**
 * Server-only style carrier for the light-probe route.
 *
 * Route modules cannot carry side-effect CSS in the clean-slate SSR compiler,
 * so the page's document rules live in a live light component imported by the
 * route and rendered with `hydrate="none"`: its Vite-processed stylesheet is
 * declared in the document head while no island script is fetched.
 */
interface LightProbePageStyleProps {
  hidden?: boolean;
}

export default function LightProbePageStyle(props: LightProbePageStyleProps) {
  const anchor = ref<HTMLElement>();
  return <span ref={anchor} class="page-style-carrier" hidden={props.hidden}></span>;
}

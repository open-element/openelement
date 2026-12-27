/**
 * /visible-probe — request-time route carrying the #606 client:visible island.
 */
import '../components/page-visible-probe.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — visible probe' };

export default function VisibleProbeRoute() {
  return <visible-page></visible-page>;
}

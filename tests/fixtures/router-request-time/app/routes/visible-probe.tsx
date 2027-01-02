import VisibleProbe from '../components/visible-probe.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — visible probe' };

export default function VisibleProbeRoute() {
  return (
    <main>
      <h1>visible probe</h1>
      <div id="visible-probe-spacer" style="height:5000px">
        spacer
      </div>
      <VisibleProbe hydrate="visible" />
    </main>
  );
}

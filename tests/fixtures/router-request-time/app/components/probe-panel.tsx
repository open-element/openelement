import { onConnect } from '@openelement/element';
import './probe-panel.css';

export default function ProbePanel() {
  onConnect(({ host }) => {
    host.setAttribute('data-panel-ready', '1');
  });
  return (
    <template shadowrootmode="open">
      <section class="probe-panel-body">
        <span id="probe-panel-marker">probe panel marker</span>
      </section>
    </template>
  );
}

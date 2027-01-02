import { onConnect } from '@openelement/element';

export default function VisibleProbe() {
  onConnect(({ host }) => {
    host.setAttribute('data-hydrated', '1');
  });
  return (
    <template shadowrootmode="open">
      <span id="visible-probe-marker">probe</span>
    </template>
  );
}

import { onConnect, onPropertyChange, signal } from '@openelement/element';

interface DecoupledViewProps {
  marker: string;
}

export default function DecoupledView(props: DecoupledViewProps) {
  const marker = signal(props.marker ?? 'content element: no marker');
  onPropertyChange('marker', (value) => {
    marker.value = value == null ? '' : String(value);
  });
  onConnect(({ host }) => {
    host.setAttribute('data-connected', '1');
    host.removeAttribute('data-disconnected');
    return () => {
      host.setAttribute('data-disconnected', '1');
    };
  });
  return <p id="decoupled-content">{marker.value}</p>;
}

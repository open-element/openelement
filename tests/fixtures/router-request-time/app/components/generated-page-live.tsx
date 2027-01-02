import { onConnect } from '@openelement/element';
import './generated-page-live.css';

interface GeneratedPageLiveCardProps {
  title: string;
  dataNote: string;
  count: number | string;
  enabled: boolean | string;
}

export default function GeneratedPageLiveCard(props: GeneratedPageLiveCardProps) {
  onConnect(({ host }) => {
    host.setAttribute('data-card-ready', '1');
  });
  const count = Number(props.count ?? 0);
  const enabled = props.enabled === true || props.enabled === '' || props.enabled === 'true';
  return (
    <template shadowrootmode="open">
      <section part="generated-page-live">
        <h1 id="generated-page-live-title" class="generated-page-live-title">
          {props.title}
        </h1>
        <p id="generated-page-live-note">{props.dataNote}</p>
        <p id="generated-page-live-count">{String(count)}</p>
        <p id="generated-page-live-enabled">{String(enabled)}</p>
      </section>
    </template>
  );
}

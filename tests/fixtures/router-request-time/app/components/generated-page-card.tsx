import { onConnect } from '@openelement/element';
import './generated-page-card.css';

interface GeneratedPageCardProps {
  title: string;
  dataNote: string;
  count: number | string;
  enabled: boolean | string;
}

export default function GeneratedPageCard(props: GeneratedPageCardProps) {
  onConnect(({ host }) => {
    host.setAttribute('data-card-ready', '1');
  });
  const count = Number(props.count ?? 0);
  const enabled = props.enabled === true || props.enabled === '' || props.enabled === 'true';
  return (
    <template shadowrootmode="open">
      <section part="generated-page">
        <h1 id="generated-page-title" class="generated-page-title">
          {props.title}
        </h1>
        <p id="generated-page-note">{props.dataNote}</p>
        <p id="generated-page-count">{String(count)}</p>
        <p id="generated-page-enabled">{String(enabled)}</p>
      </section>
    </template>
  );
}

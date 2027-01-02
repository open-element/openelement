import { onConnect } from '@openelement/element';
import './styled-badge.css';

export default function StyledBadge() {
  onConnect(({ host }) => {
    host.setAttribute('data-badge-ready', '1');
  });
  return (
    <div class="styled-badge">
      <span class="styled-shared">badge</span>
    </div>
  );
}

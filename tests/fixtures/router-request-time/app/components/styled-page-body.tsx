import { onConnect } from '@openelement/element';
import './page-styled.css';

interface StyledPageBodyProps {
  idText: string;
}

export default function StyledPageBody(props: StyledPageBodyProps) {
  onConnect(({ host }) => {
    host.setAttribute('data-styled-ready', '1');
  });
  return (
    <p id="styled-page-id" class="styled-shared">
      {props.idText}
    </p>
  );
}

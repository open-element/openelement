import { provideContext, useContext } from '@openelement/element/lifecycle';
import { themeContext } from './context-token.ts';

export const openElement = {
  root: 'light',
  properties: { seed: { default: 0 } },
};

function HostlessReader(_props: {}) {
  const theme = useContext(themeContext);
  return <span>{theme.value}</span>;
}

export default function ContextProvider(props: { seed: number }) {
  provideContext(themeContext, () => 'v' + props.seed);
  return (
    <section>
      <HostlessReader />
    </section>
  );
}

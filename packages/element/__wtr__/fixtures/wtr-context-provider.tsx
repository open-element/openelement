import { provideContext, useContext } from '@openelement/element/lifecycle';
import { defineIslandConfig } from '@openelement/router';
import { themeContext } from '../fixtures/context-token.ts';

export const openElement = defineIslandConfig({
  root: 'light',
  properties: { seed: { default: 0 } },
});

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

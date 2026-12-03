import { useContext } from '@openelement/element/lifecycle';
import { defineIslandConfig } from '@openelement/router';
import { observeTheme, secondaryContext, themeContext } from '../fixtures/context-token.ts';

export const openElement = defineIslandConfig({ root: 'light' });

export default function ProtocolContextReader() {
  const primary = useContext(themeContext);
  const secondary = useContext(secondaryContext);
  const primaryProbe = observeTheme(primary);
  const secondaryProbe = observeTheme(secondary);
  return (
    <p>
      {primary.value} / {secondary.value}
    </p>
  );
}

import { useContext } from '@openelement/element/lifecycle';
import { defineIslandConfig } from '@openelement/router';
import { observeTheme, themeContext } from '../fixtures/context-token.ts';

export const openElement = defineIslandConfig({ root: 'light' });

export default function ContextReader() {
  const theme = useContext(themeContext);
  const observedTheme = observeTheme(theme);
  return <p>{observedTheme.value}</p>;
}

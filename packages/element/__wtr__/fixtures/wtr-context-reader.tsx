import { useContext } from '@openelement/element';
import { observeTheme, themeContext } from './context-token.ts';

export const openElement = { root: 'light' };

export default function ContextReader() {
  const theme = useContext(themeContext);
  const observedTheme = observeTheme(theme);
  return <p>{observedTheme.value}</p>;
}

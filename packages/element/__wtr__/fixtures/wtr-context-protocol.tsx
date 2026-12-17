import { useContext } from '@openelement/element/lifecycle';
import { observeTheme, secondaryContext, themeContext } from './context-token.ts';

export const openElement = { root: 'light' };

export default function ProtocolContextReader() {
  const primary = useContext(themeContext);
  const secondary = useContext(secondaryContext);
  const observedPrimary = observeTheme(primary);
  const observedSecondary = observeTheme(secondary);
  return (
    <p>
      {observedPrimary.value} / {observedSecondary.value}
    </p>
  );
}

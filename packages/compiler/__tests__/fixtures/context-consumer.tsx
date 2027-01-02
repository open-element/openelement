import { useContext } from '@openelement/element';
import { themeContext } from './context-token.js';

export default function ThemeConsumer() {
  const theme = useContext(themeContext);
  return <output class='theme-value'>{theme.value}</output>;
}

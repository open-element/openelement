import { provideContext, signal } from '@openelement/element';
import { themeContext } from './context-token.js';

export default function ThemeProvider() {
  const theme = signal('dark');
  provideContext(themeContext, theme);

  return (
    <template shadowrootmode='open'>
      <button
        type='button'
        class='flip'
        onClick={() => {
          theme.value = theme.value === 'dark' ? 'light' : 'dark';
        }}
      >
        flip
      </button>
      <slot></slot>
    </template>
  );
}

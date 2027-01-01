import ThemeConsumer from './context-consumer';
import ThemeProvider from './context-provider';

export default function ContextPage() {
  return (
    <ThemeProvider>
      <ThemeConsumer />
    </ThemeProvider>
  );
}

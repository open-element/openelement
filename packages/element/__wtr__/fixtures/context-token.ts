import { createContext } from '../../src/internal/core/signal-context.ts';
import type { WritableSignal } from '../../src/internal/signal/index.ts';

export const themeContext = createContext(Symbol('theme'), 'theme-default');
export const secondaryContext = createContext(Symbol('secondary'), 'secondary-default');
export const themeWrites: string[] = [];
let failNextSetup = false;

export function failNextThemeSetup(): void {
  failNextSetup = true;
}

// Observe every bridge write, including a duplicate of the current value.
// Subscriber callbacks would coalesce identical writes and hide that defect.
export function observeTheme(theme: WritableSignal<string>): WritableSignal<string> {
  const { get, set } = Object.getOwnPropertyDescriptor(theme, 'value')!;
  Object.defineProperty(theme, 'value', {
    get,
    set(value: string) {
      themeWrites.push(value);
      set!.call(theme, value);
    },
  });
  if (failNextSetup) {
    failNextSetup = false;
    throw new Error('fixture setup failed');
  }
  return theme;
}

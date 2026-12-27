import { FacadeErrorCode, frameworkError } from './internal/core/errors.ts';
import type { JSX } from './jsx-runtime.ts';

declare const elementBrand: unique symbol;

/** Root rendering mode: Light DOM, open Shadow DOM, or closed Shadow DOM. */
export type RootMode = 'light' | 'open' | 'closed';
/** When a live component hydrates: on load, idle, visible, client-only, or a media query. */
export type HydrationStrategy =
  | 'load'
  | 'idle'
  | 'visible'
  | 'client-only'
  | { readonly media: string };
/** Per-property attribute mapping and reflection options for `defineElement`. */
export interface ElementPropertyOption {
  attribute?: string | false;
  reflect?: boolean;
}
/** Options for the `defineElement` escape hatch (tag, shadow, form association, island, styles, props). */
export interface DefineElementOptions<P extends Record<string, unknown>> {
  tag?: string;
  shadow?: boolean | { mode?: 'open' | 'closed'; delegatesFocus?: boolean };
  formAssociated?: boolean;
  island?: boolean;
  styles?: readonly string[];
  props?: Partial<Record<keyof P, ElementPropertyOption>>;
}
/** A component branded by `defineElement` with its declared element options. */
export type DefinedElement<P> = ((props: P) => JSX.Element) & { readonly [elementBrand]: true };

/** Declare a component for the Element Vite compiler. */
export function defineElement<P extends Record<string, unknown>>(
  component: (props: P) => JSX.Element,
  options: DefineElementOptions<P>,
): DefinedElement<P> {
  void component;
  void options;
  throw frameworkError(
    FacadeErrorCode.JSX_OUTSIDE_COMPILER,
    '[openElement] defineElement() requires the OpenElement Vite plugin.',
    { phase: 'build' },
  );
}

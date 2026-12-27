import { FacadeErrorCode, frameworkError } from './internal/core/errors.ts';
import type { JSX } from './jsx-runtime.ts';

declare const elementBrand: unique symbol;

export type RootMode = 'light' | 'open' | 'closed';
export type HydrationStrategy =
  | 'load'
  | 'idle'
  | 'visible'
  | 'client-only'
  | { readonly media: string };
export interface ElementPropertyOption {
  attribute?: string | false;
  reflect?: boolean;
}
export interface DefineElementOptions<P extends Record<string, unknown>> {
  tag?: string;
  shadow?: boolean | { mode?: 'open' | 'closed'; delegatesFocus?: boolean };
  formAssociated?: boolean;
  island?: boolean;
  styles?: readonly string[];
  props?: Partial<Record<keyof P, ElementPropertyOption>>;
}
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

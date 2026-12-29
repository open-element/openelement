import { FacadeErrorCode, frameworkError } from './internal/core/errors.ts';
import type { JSX } from './jsx-runtime.ts';

/** Root rendering mode: Light DOM, open Shadow DOM (`shadow`), or closed Shadow DOM. */
export type RootMode = 'light' | 'shadow' | 'closed';
/** Per-property attribute mapping and reflection options for `defineElement`. */
export interface ElementPropertyOption {
  attribute?: string | false;
  reflect?: boolean;
}
/**
 * Options for the `defineElement` escape hatch (tag, root, form association,
 * island, props). Standalone `defineElement` does not accept a `styles` field
 * (not even an empty array): declare `styles` on the Router `openElement`
 * sidecar, import CSS explicitly, or use platform CSS (`::part()`, custom
 * properties).
 */
export interface DefineElementOptions<P extends Record<string, unknown> = Record<string, unknown>> {
  tag?: string;
  /** Root rendering mode; defaults to `'light'`. */
  root?: RootMode;
  formAssociated?: boolean;
  /** Explicit liveness marker; a standalone `defineElement` module is already a live custom element. */
  island?: boolean;
  props?: Partial<Record<keyof P, ElementPropertyOption>>;
}
/**
 * A component branded by `defineElement` with its declared element options
 * (spec 05): the compile-time brand is a phantom property; runtime trust is
 * checked separately and the brand never survives serialization.
 */
export type DefinedElementComponent<P extends Record<string, unknown>> = ((
  props: P,
) => JSX.Element) & {
  readonly __oeDefinedElement: unique symbol;
};

/** Declare a component for the Element Vite compiler. */
export function defineElement<P extends Record<string, unknown>>(
  component: (props: P) => JSX.Element,
  options: DefineElementOptions<P>,
): DefinedElementComponent<P> {
  void component;
  void options;
  throw frameworkError(
    FacadeErrorCode.JSX_OUTSIDE_COMPILER,
    '[openElement] defineElement() requires the OpenElement Vite plugin.',
    { phase: 'build' },
  );
}

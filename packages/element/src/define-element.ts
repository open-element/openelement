import { FacadeErrorCode, frameworkError } from './internal/core/errors.ts';
import type { JSX } from './jsx-runtime.ts';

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
export interface DefineElementOptions<P extends Record<string, unknown> = Record<string, unknown>> {
  tag?: string;
  shadow?: boolean | { mode?: 'open' | 'closed'; delegatesFocus?: boolean };
  formAssociated?: boolean;
  /** Explicit liveness marker; a standalone `defineElement` module is already a live custom element. */
  island?: boolean;
  /**
   * Stylesheet paths for Router `openElement` sidecars. The standalone
   * `element()` compiler does not resolve stylesheet assets yet: a non-empty
   * array fails the build with `OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED`;
   * import CSS explicitly or use the Router sidecar instead.
   */
  styles?: readonly string[];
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

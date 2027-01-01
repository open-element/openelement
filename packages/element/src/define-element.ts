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
 * Options for the Layer-2 `defineElement` escape hatch. In Beta 4 the wrapper
 * is scoped to external Web Component contract metadata: the public tag, the
 * default hydration strategy, attribute/reflection mappings and an explicit
 * liveness island marker. Standalone `defineElement` does not accept a
 * `styles` field (not even an empty array): import CSS explicitly
 * (`import './counter.css'`) or use platform CSS (`::part()`, custom
 * properties).
 */
export interface DefineElementOptions<P extends Record<string, unknown> = Record<string, unknown>> {
  /** Public custom-element tag. Required for published component packages. */
  tag?: string;
  /** Default hydration strategy when the caller does not pass `hydrate`. */
  hydrate?: 'load' | 'idle' | 'visible' | 'only';
  /**
   * @deprecated Declare Shadow DOM with a native root
   * `<template shadowrootmode="open">` (or `"closed"`) as the component's root
   * JSX instead. Accepted during the Beta 4 compatibility window.
   */
  root?: RootMode;
  /**
   * @deprecated Call `useFormInternals()` inside the component instead; the
   * compiler emits `static formAssociated = true` automatically. Accepted
   * during the Beta 4 compatibility window.
   */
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

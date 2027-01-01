/**
 * Supported JSX transform entrypoint for Element authors.
 *
 * This module exists only so TSX sources typecheck
 * (`jsxImportSource: @openelement/element`) while authoring components that
 * the OpenElement Vite plugin lowers to generated element modules. Compiled output
 * never calls these factories, so `jsx`/`jsxs`/`Fragment` fail closed with a
 * diagnostic: JSX executing at runtime means the module never passed through
 * the compiler.
 */
import { jsxOutsideCompiler } from './internal/core/compile-lifecycle.ts';

/** Typechecking-only factory; fails closed when executed at runtime. */
export function jsx(_type: unknown, _props: unknown): JSX.Element {
  return jsxOutsideCompiler();
}

/** Typechecking-only factory; fails closed when executed at runtime. */
export function jsxs(_type: unknown, _props: unknown): JSX.Element {
  return jsxOutsideCompiler();
}

/** Typechecking-only fragment marker; fails closed when executed at runtime. */
export function Fragment(_props?: unknown): JSX.Element {
  return jsxOutsideCompiler();
}

/**
 * ADR-0207 §4 — call-site hydration override on live island JSX call sites.
 * `hydrate` is compiler-reserved: it is consumed at compile time and never
 * leaked to the component's own props record.
 */
export type IslandHydrateStrategy = 'load' | 'idle' | 'visible' | 'only';

/** JSX type interface consumed by TypeScript's automatic JSX transform. */
export declare namespace JSX {
  /**
   * JSX expression result — a nominal opaque type. The compiler lowers JSX
   * expressions into generated element code at build time; at runtime no
   * JSX value exists, so this type is intentionally uninhabited.
   */
  interface Element {
    readonly __compiledJsxElement: unique symbol;
  }

  interface ElementClass {
    render(): unknown;
  }

  /**
   * Native Declarative Shadow DOM `<template>` attributes (ADR-0207 §3):
   * `shadowrootmode` is the opt-in and the standard DSD flags are forwarded
   * natively. Ordinary `<template>` elements without `shadowrootmode` keep
   * their platform HTML semantics.
   */
  interface TemplateAttributes {
    shadowrootmode?: 'open' | 'closed';
    shadowrootdelegatesfocus?: boolean;
    shadowrootclonable?: boolean;
    shadowrootserializable?: boolean;
    [attribute: string]: unknown;
  }

  interface IntrinsicElements {
    template: TemplateAttributes & { children?: unknown };
    [elemName: string]: Record<string, unknown>;
  }

  interface IntrinsicAttributes {
    key?: string | number;
    ref?: (el: globalThis.Element) => void;
    /**
     * Call-site hydration strategy (ADR-0207 §4). Accepted on every JSX
     * component call without widening the component's own props contract.
     */
    hydrate?: IslandHydrateStrategy;
    /**
     * Slotted / projected children (e.g. a shadow DSD `<slot />` host with no
     * declared JS props). Accepted without widening the component's own props.
     */
    children?: unknown;
  }

  interface ElementAttributesProperty {
    props: Record<string, unknown>;
  }

  interface ElementChildrenAttribute {
    children: unknown;
  }
}

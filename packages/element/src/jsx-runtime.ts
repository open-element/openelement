import { OpenElementError } from '@openelement/protocol/errors';
import type { HydrateStrategy } from '@openelement/protocol/island';

function fail(): never {
  throw new OpenElementError(
    'OE_JSX_OUTSIDE_COMPILER',
    'JSX executed outside the OpenElement compiler pipeline',
  );
}

/** Typechecking-only factory; fails closed if executed at runtime. */
export function jsx(_type: unknown, _props: unknown, _key?: unknown): never {
  return fail();
}

/** Typechecking-only factory; fails closed if executed at runtime. */
export function jsxs(_type: unknown, _props: unknown, _key?: unknown): never {
  return fail();
}

/** Typechecking-only fragment marker; fails closed if executed at runtime. */
export function Fragment(_props?: unknown): never {
  return fail();
}

/** JSX type interface consumed by TypeScript's automatic JSX transform. */
export declare namespace JSX {
  interface Element {
    readonly __oeJsxElement: unique symbol;
  }

  interface ElementClass {
    render(): unknown;
  }

  type IslandHydrateStrategy = HydrateStrategy;

  interface TemplateAttributes {
    shadowrootmode?: 'open' | 'closed';
    shadowrootdelegatesfocus?: boolean;
    shadowrootclonable?: boolean;
    shadowrootserializable?: boolean;
    [attribute: string]: unknown;
  }

  interface HTMLAttributes {
    popover?: string | boolean;
    popovertarget?: string;
    popovertargetaction?: string;
    commandfor?: string;
    command?: string;
    inert?: boolean;
    enterkeyhint?: string;
    inputmode?: string;
    class?: string;
    className?: string;
    style?: string | Record<string, string | number | null | undefined>;
    ref?: unknown;
    key?: string | number;
    children?: unknown;
    [attribute: string]: unknown;
  }

  interface IntrinsicElements {
    template: TemplateAttributes & {
      key?: string | number;
      ref?: unknown;
      hydrate?: IslandHydrateStrategy;
      media?: string;
      children?: unknown;
    };
    [elemName: string]: HTMLAttributes;
  }

  interface IntrinsicAttributes {
    key?: string | number;
    ref?: unknown;
    hydrate?: IslandHydrateStrategy;
    media?: string;
    children?: unknown;
  }

  interface ElementAttributesProperty {
    props: Record<string, unknown>;
  }

  interface ElementChildrenAttribute {
    children: unknown;
  }
}

export type IslandHydrateStrategy = JSX.IslandHydrateStrategy;
export type TemplateAttributes = JSX.TemplateAttributes;
export type HTMLAttributes = JSX.HTMLAttributes;

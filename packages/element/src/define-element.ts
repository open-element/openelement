import { OpenElementError } from '@openelement/protocol/errors';
import {
  isValidCustomElementTag,
  type HydrateStrategy,
  type RootMode,
} from '@openelement/protocol/island';

export type { RootMode };

/** Per-property attribute mapping and reflection options for `defineElement`. */
export interface ElementPropertyOption {
  attribute?: string | false;
  reflect?: boolean;
}

/** Options for the Layer-2 `defineElement` escape hatch. */
export interface DefineElementOptions<P extends Record<string, unknown> = Record<string, unknown>> {
  tag?: string;
  hydrate?: HydrateStrategy;
  props?: Partial<Record<keyof P, ElementPropertyOption>>;
  island?: boolean;
  root?: RootMode;
  formAssociated?: boolean;
}

/** Component branded by `defineElement` with its declared options. */
export type DefinedElementComponent<P extends Record<string, unknown> = Record<string, unknown>> =
  ((props: P) => unknown) & {
    readonly __oeDefinedElement: true;
    readonly __oeElementOptions: DefineElementOptions<P>;
  };

/** Declare Layer-2 metadata for a component package entry. */
export function defineElement<P extends Record<string, unknown>>(
  component: (props: P) => unknown,
  options: DefineElementOptions<P> = {},
): DefinedElementComponent<P> {
  if (options.tag !== undefined && !isValidCustomElementTag(options.tag)) {
    throw new OpenElementError('OE_INVALID_TAG_NAME', `Invalid custom element tag: ${options.tag}`);
  }
  return Object.assign(component, {
    __oeDefinedElement: true as const,
    __oeElementOptions: options,
  }) as DefinedElementComponent<P>;
}

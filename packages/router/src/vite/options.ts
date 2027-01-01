import type {
  OpenElementAdapter,
  OpenElementMiddlewareOptions,
  OpenElementOptions,
  OpenElementTailwindOptions,
  SiteHeadOptions,
  SpeculationRulesOption,
} from '../types.ts';

/** Fully normalized `openElement()` options. */
export interface ResolvedOpenElementOptions {
  readonly routesDir: string;
  readonly islandsDir: string;
  readonly layout: boolean | string;
  readonly tailwind: boolean | OpenElementTailwindOptions;
  readonly head: SiteHeadOptions;
  readonly speculationRules: SpeculationRulesOption | undefined;
  readonly viewTransitions: boolean;
  readonly adapters: readonly OpenElementAdapter[];
  readonly base: string;
  readonly middleware: OpenElementMiddlewareOptions;
}

/** Fill defaults for every `openElement()` option. */
export function resolveOpenElementOptions(
  options: OpenElementOptions = {},
): ResolvedOpenElementOptions {
  const base = options.base ?? '/';
  return {
    routesDir: options.routesDir ?? 'app/routes',
    islandsDir: options.islandsDir ?? 'app/components',
    layout: options.layout ?? true,
    tailwind: options.tailwind ?? false,
    head: {
      ...(options.head ?? {}),
      stylesheets: [...(options.head?.stylesheets ?? [])],
      scripts: [...(options.head?.scripts ?? [])],
    },
    speculationRules: options.speculationRules,
    viewTransitions: options.viewTransitions === true,
    adapters: options.adapters ?? [],
    base: base.length > 0 ? base : '/',
    middleware: {
      ...(options.middleware ?? {}),
    },
  };
}

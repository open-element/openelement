import type {
  ExternalIslandOption,
  OpenElementAdapter,
  OpenElementMiddlewareOptions,
  OpenElementOptions,
  OpenElementTailwindOptions,
  SiteHeadOptions,
  SpeculationRulesOption,
} from '../types.ts';
import type { HydrateStrategy } from '@openelement/protocol/island';
import { isValidCustomElementTag } from '@openelement/protocol/island';

/** Normalized third-party island registration. */
export interface ResolvedExternalIsland {
  readonly entry: string;
  readonly activate: HydrateStrategy;
}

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
  readonly externalIslands: Readonly<Record<string, ResolvedExternalIsland>>;
  readonly base: string;
  readonly middleware: OpenElementMiddlewareOptions;
}

/** Fill defaults for every `openElement()` option. */
export function resolveOpenElementOptions(
  options: OpenElementOptions = {},
): ResolvedOpenElementOptions {
  const base = options.base ?? '/';
  const externalIslands: Record<string, ResolvedExternalIsland> = {};
  for (const [tag, raw] of Object.entries(options.externalIslands ?? {})) {
    if (!isValidCustomElementTag(tag)) {
      throw new Error(`[openElement] invalid externalIslands tag: ${tag}`);
    }
    const resolved = normalizeExternalIsland(raw);
    externalIslands[tag] = resolved;
  }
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
    externalIslands,
    base: base.length > 0 ? base : '/',
    middleware: {
      ...(options.middleware ?? {}),
    },
  };
}

function normalizeExternalIsland(raw: ExternalIslandOption): ResolvedExternalIsland {
  if (typeof raw === 'string') return { entry: raw, activate: 'load' };
  return { entry: raw.entry, activate: raw.activate ?? 'load' };
}

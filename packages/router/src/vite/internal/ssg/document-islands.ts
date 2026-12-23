import {
  ensureDeepFragmentNavigation,
  ensurePreHydrationClickCapture,
} from './element-document-services.ts';
import { createIslandSchedulerWithStrategies } from './island-scheduler.ts';
import type { IslandSchedulerDeps } from './island-scheduler.ts';

type IslandEntry = readonly [
  strategy: keyof IslandSchedulerDeps['strategies'],
  activate: (tag: string) => Promise<unknown>,
  matchMedia?: () => MediaQueryList | null,
];

interface DocumentIslandOptions {
  bootstrapUrl: string;
  entries: Record<string, IslandEntry>;
  idleFallbackTimeoutMs: number;
  strategies: Parameters<typeof createIslandSchedulerWithStrategies>[1];
  enhance?: (
    log: IslandSchedulerDeps['log'],
    tags: string[],
    observeVisible: () => void,
  ) => () => void;
}

export function startDocumentIslands(options: DocumentIslandOptions): void {
  const scripts = [
    ...document.querySelectorAll<HTMLScriptElement>('body > script[type="module"][src]'),
  ];
  const bootstrap = scripts.findLast((script) => script.src === options.bootstrapUrl);
  const selection = bootstrap?.getAttribute('data-oe-islands');
  const selected = selection === '*' ? Object.keys(options.entries) : (selection?.split(' ') ?? []);
  const map: IslandSchedulerDeps['map'] = Object.create(null);
  const strategies = { load: [], idle: [], visible: [], media: [], only: [] } as Record<
    IslandEntry[0],
    string[]
  >;
  const mediaQueries: NonNullable<IslandSchedulerDeps['mediaQueries']> = Object.create(null);

  ensureDeepFragmentNavigation();
  for (const tag of selected) {
    if (!Object.hasOwn(options.entries, tag) || map[tag]) continue;
    const [strategy, activate, matchMedia] = options.entries[tag]!;
    strategies[strategy].push(tag);
    if (matchMedia) mediaQueries[tag] = matchMedia();
    map[tag] = () => activate(tag);
  }

  // Install before the scheduler can start imports or upgrade existing hosts.
  const tags = Object.keys(map);
  if (tags.length > 0) ensurePreHydrationClickCapture(document, tags);
  const deps: IslandSchedulerDeps = {
    log: { warn: (...args: unknown[]) => console.warn('[openElement]', ...args) },
    win: window,
    doc: document,
    map,
    strategies,
    mediaQueries,
    idleFallbackTimeoutMs: options.idleFallbackTimeoutMs,
    onIslandLoaded: null,
  };
  const scheduler = createIslandSchedulerWithStrategies(deps, options.strategies);
  // Factories resolve asynchronously, after the scheduler exposes its rescan hook.
  if (options.enhance)
    deps.onIslandLoaded = options.enhance(deps.log, tags, scheduler.observeVisible);
}

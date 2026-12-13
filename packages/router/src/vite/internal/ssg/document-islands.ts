import {
  ensureDeepFragmentNavigation,
  ensurePreHydrationClickCapture,
} from './element-document-services.ts';
import { createIslandSchedulerWithStrategies } from './island-scheduler.ts';
import type { IslandSchedulerDeps } from './island-scheduler.ts';
import {
  ISLAND_CATALOGUE_SCRIPT_TYPE,
  type IslandCatalogueEntry,
} from './document-island-catalogue.ts';

interface DocumentIslandOptions {
  bootstrapUrl: string;
  preload: <T>(
    load: () => Promise<T>,
    css: readonly string[] | undefined,
    importerUrl: string,
  ) => Promise<T>;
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
  const script = bootstrap?.previousElementSibling;
  const catalogue = script?.matches(`script[type="${ISLAND_CATALOGUE_SCRIPT_TYPE}"]`)
    ? (JSON.parse(script.textContent || '[]') as IslandCatalogueEntry[])
    : [];
  const map: IslandSchedulerDeps['map'] = Object.create(null);
  const strategies = { load: [], idle: [], visible: [], media: [], only: [] } as Record<
    IslandCatalogueEntry[1],
    string[]
  >;
  const mediaQueries: NonNullable<IslandSchedulerDeps['mediaQueries']> = Object.create(null);
  const shared: IslandSchedulerDeps['map'] = Object.create(null);

  ensureDeepFragmentNavigation();
  for (const [tag, strategy, activationUrl, query, css] of catalogue) {
    strategies[strategy].push(tag);
    if (strategy === 'media' && query != null && typeof window.matchMedia === 'function') {
      mediaQueries[tag] = window.matchMedia(query);
    }

    // Keep the first tag and CSS for all hosts sharing an activation.
    let pending: Promise<unknown> | undefined;
    // Vite already wraps dynamic imports. Nesting that wrapper in preload
    // would dispatch vite:preloadError twice for one failed activation.
    const activate = async () => {
      if (css) await options.preload(() => Promise.resolve(), css, options.bootstrapUrl);
      const module = await import(/* @vite-ignore */ activationUrl);
      return module?.default(tag);
    };
    map[tag] = shared[activationUrl] ??= () => (pending ??= activate());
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

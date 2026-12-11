/**
 * Minimal standard-mechanism replacement for Node's EventEmitter in the dev
 * rescan tests (the dev rescan tests use EventTarget or a minimal standard
 * mechanism, never `node:events`). It covers exactly the
 * Vite FSWatcher surface the core plugin touches: `on`/`off` for
 * `add`/`change`/`unlink`, `add`, and a test-only `emit`.
 */
export class TestFileWatcher {
  #handlers = new Map<string, Set<(path: string) => void>>();

  add(_path: string): void {}

  on(event: string, handler: (path: string) => void): void {
    const handlers = this.#handlers.get(event) ?? new Set();
    handlers.add(handler);
    this.#handlers.set(event, handlers);
  }

  off(event: string, handler: (path: string) => void): void {
    this.#handlers.get(event)?.delete(handler);
  }

  emit(event: string, path: string): void {
    for (const handler of [...(this.#handlers.get(event) ?? [])]) handler(path);
  }
}

/** Test the independent client and SSR caches and Vite's separate union accessor. */
export function testDevModuleGraphs(
  onInvalidate: (id: string, environment: 'client' | 'ssr' | 'union') => void = () => {},
  modulesByFile: () => Set<{ id: string }> = () => new Set(),
) {
  const graph = (environment: 'client' | 'ssr' | 'union') => ({
    getModuleById: (id: string) => ({ id }),
    getModulesByFile: modulesByFile,
    invalidateModule: ({ id }: { id: string }) => onInvalidate(id, environment),
    idToModuleMap: new Map(),
  });
  return {
    moduleGraph: graph('union'),
    environments: {
      client: { moduleGraph: graph('client') },
      ssr: { moduleGraph: graph('ssr') },
    },
  };
}

/** Await package admission before dispatching any filesystem event. */
export async function configureTestWatcher(
  core: { configureServer?: (server: unknown) => unknown },
  root: string,
  modulesByFile?: () => Set<{ id: string }>,
) {
  const watcher = new TestFileWatcher();
  const sent: unknown[] = [];
  const invalidated: string[] = [];
  const ssrInvalidated: string[] = [];
  await core.configureServer!({
    config: { root },
    watcher,
    hot: { send: (payload: unknown) => sent.push(payload) },
    ...testDevModuleGraphs(
      (id, env) => (env === 'ssr' ? ssrInvalidated : invalidated).push(id),
      modulesByFile,
    ),
    httpServer: null,
  });
  return { watcher, sent, invalidated, ssrInvalidated };
}

export async function waitFor(
  predicate: () => boolean,
  what: string,
  timeoutMs = 2000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

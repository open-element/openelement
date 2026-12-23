import { basename } from 'pathe';
import type { Plugin, Rolldown, ViteDevServer } from 'vite';
import { fetchListener, type FetchHandler } from '../internal/node-http.ts';
import { normalizeModuleId } from './internal/module-id.ts';

// Only display public plugin diagnostic fields. Source and stack stay in the terminal.
function moduleLocation({ loc, id }: Rolldown.RolldownError): string {
  const file = loc?.file ?? id;
  if (typeof file !== 'string' || file.includes('\0')) return '';
  const name = basename(normalizeModuleId(file));
  if (!/^[\w.-]+\.[cm]?[jt]sx?$/i.test(name)) return '';
  return loc && Number.isInteger(loc.line) && Number.isInteger(loc.column)
    ? `${name}:${loc.line}:${loc.column + 1}`
    : name;
}

// Vite handles its own assets and base before the application sees the request.
export function devListener<T>(
  dev: ViteDevServer,
  entry: string,
  hasClient: boolean,
  dispatch: (mod: T, request: Request) => Response | Promise<Response>,
  errorClient?: () => string,
  pageError?: (req: Request) => string | undefined,
): ReturnType<typeof fetchListener> {
  const { config } = dev;
  return fetchListener(async (req) => {
    const pageCode = pageError?.(req);
    let loaded = false;
    try {
      if (pageCode) throw new Error(pageCode);
      const mod = await dev.ssrLoadModule(entry);
      loaded = true;
      return await dispatch(mod as T, req);
    } catch (error) {
      // Keep the dev connection on a failed navigation so saving a fix recovers the page.
      const navigation =
        hasClient &&
        config.server.hmr !== false &&
        req.method === 'GET' &&
        req.headers.get('accept')?.includes('text/html');
      // Compiler diagnostics are structured. Never serialize arbitrary error messages or frames.
      const diagnostic =
        !loaded &&
        error instanceof Error &&
        'diagnostics' in error &&
        Array.isArray(error.diagnostics)
          ? error.diagnostics[0]
          : undefined;
      const code =
        pageCode ??
        (typeof diagnostic?.code === 'string' && /^OE[A-Z0-9_]+$/.test(diagnostic.code)
          ? diagnostic.code
          : '');
      if (!navigation && !code) throw error;
      config.logger.error(String(error));
      // Native compiler coordinates are already one-based. Only expose a relative source path.
      const location =
        code &&
        typeof diagnostic?.file === 'string' &&
        /^(?:[\w-]+\/)*[\w.-]+\.[cm]?[jt]sx?$/i.test(diagnostic.file) &&
        Number.isInteger(diagnostic.line) &&
        Number.isInteger(diagnostic.character)
          ? `${diagnostic.file}:${diagnostic.line}:${diagnostic.character}`
          : !loaded && error instanceof Error
            ? moduleLocation(error)
            : '';
      const reason = code || 'Module error';
      const detail = location
        ? `${reason} in <code>${location}</code>. See the dev server terminal.`
        : code || 'Internal Server Error';
      if (!navigation)
        return new Response([code, location].join(' ').trim(), {
          status: 500,
          headers: { 'cache-control': 'no-store' },
        });
      const retry = errorClient ? `<script type="module" src="/${errorClient()}"></script>` : '';
      const html = await dev.transformIndexHtml(
        new URL(req.url).pathname,
        `<!doctype html><html><head><title>Internal Server Error</title></head><body data-open-error>${detail}${retry}</body></html>`,
      );
      return new Response(html, {
        status: 500,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
  }, 'localhost');
}

export function nativeDevServer(
  entry: string,
  errorClient: string,
  pageError?: (req: Request) => string | undefined,
): Plugin {
  return {
    name: 'open:dev-server',
    apply: 'serve',
    config: () => ({ appType: 'custom' }),
    configureServer(dev) {
      // Vite may have no client update for an SSR-only import. Only failed
      // documents listen, and all tabs share a single retry on the next save.
      const retry = () => dev.hot.send({ type: 'custom', event: 'open:ssr-retry' });
      const serve = devListener<{ openElementHandler: FetchHandler }>(
        dev,
        entry,
        true,
        (mod, req) => mod.openElementHandler(req),
        () => {
          dev.watcher.off('change', retry);
          dev.watcher.once('change', retry);
          return errorClient;
        },
        pageError,
      );
      return () => {
        dev.middlewares.use(serve);
      };
    },
  };
}

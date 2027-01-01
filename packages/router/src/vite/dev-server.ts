import { basename } from 'pathe';
import type { Plugin, Rolldown, ViteDevServer } from 'vite';
import { escapeHtml } from '@openelement/protocol/framework';
import {
  fetchListener,
  type FetchHandler,
  type FetchListenerOptions,
} from '../internal/node-http.ts';
import { deploymentBasePath } from '../internal/deployment-base.ts';
import { normalizeModuleId } from './internal/module-id.ts';

export interface DevPageDiagnostic {
  readonly code: string;
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
}

const SAFE_RELATIVE_SOURCE_PATH = /^(?:[\w-]+\/)*[\w.-]+\.[cm]?[jt]sx?$/i;

function formatSafeLocation(file: unknown, line: unknown, column: unknown): string {
  if (typeof file !== 'string' || !SAFE_RELATIVE_SOURCE_PATH.test(file)) return '';
  return Number.isInteger(line) && Number.isInteger(column) ? `${file}:${line}:${column}` : file;
}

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
export interface DevListenerOptions {
  /**
   * The configured Vite base (for example `/sub/`). Vite's base middleware
   * strips it from `req.url` before this listener runs; native framework mode
   * restores the public URL from `req.originalUrl` so loaders, middleware and
   * API contexts observe the deployed URL. Explicit HTTP mode omits this and
   * keeps Vite's stripped target.
   */
  readonly publicBase?: string;
}

export function devListener<T>(
  dev: ViteDevServer,
  entry: string,
  hasClient: boolean,
  dispatch: (mod: T, request: Request) => Response | Promise<Response>,
  errorClient?: () => string,
  pageError?: (req: Request) => DevPageDiagnostic | string | undefined,
  options: DevListenerOptions = {},
): ReturnType<typeof fetchListener> {
  const { config } = dev;
  const publicBase = deploymentBasePath(options.publicBase);
  const listenerOptions: FetchListenerOptions | undefined =
    publicBase === ''
      ? undefined
      : {
          targetUrl: (req) => {
            const originalUrl = (req as { originalUrl?: unknown }).originalUrl;
            if (typeof originalUrl !== 'string') return undefined;
            return originalUrl === publicBase ||
              originalUrl.startsWith(`${publicBase}/`) ||
              originalUrl.startsWith(`${publicBase}?`)
              ? originalUrl
              : undefined;
          },
        };
  const listener = async (req: Request): Promise<Response> => {
    const rawPageError = pageError?.(req);
    const pageDiagnostic: DevPageDiagnostic | undefined =
      typeof rawPageError === 'string' ? { code: rawPageError } : rawPageError;
    const pageCode = pageDiagnostic?.code;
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
        formatSafeLocation(pageDiagnostic?.file, pageDiagnostic?.line, pageDiagnostic?.column) ||
        (code
          ? formatSafeLocation(diagnostic?.file, diagnostic?.line, diagnostic?.character)
          : '') ||
        (!loaded && error instanceof Error ? moduleLocation(error) : '');
      const reason = escapeHtml(code || 'Module error');
      const detail = location
        ? `${reason} in <code>${escapeHtml(location)}</code>. See the dev server terminal.`
        : escapeHtml(code || 'Internal Server Error');
      if (!navigation)
        return new Response([code, location].join(' ').trim(), {
          status: 500,
          headers: { 'cache-control': 'no-store' },
        });
      // The recovery script is injected after Vite's HTML transform so Vite
      // does not apply the configured base a second time to its root-relative
      // src; the public base is added here explicitly.
      const retryMarker = '<!--open-element-error-recovery-->';
      const transformed = await dev.transformIndexHtml(
        new URL(req.url).pathname,
        `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Internal Server Error</title></head><body data-open-error><main><h1>500 Internal Server Error</h1>${detail}</main>${errorClient ? retryMarker : ''}</body></html>`,
      );
      const html = errorClient
        ? transformed.replace(
            retryMarker,
            `<script type="module" src="${publicBase}/${errorClient()}"></script>`,
          )
        : transformed;
      return new Response(html, {
        status: 500,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
  };
  return fetchListener(listener, 'localhost', {}, listenerOptions);
}

export function nativeDevServer(
  entry: string,
  errorClient: string,
  pageError?: (req: Request) => DevPageDiagnostic | string | undefined,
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
        { publicBase: dev.config.base },
      );
      return () => {
        dev.middlewares.use(serve);
      };
    },
  };
}

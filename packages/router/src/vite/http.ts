import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Plugin, ViteDevServer } from 'vite';
import { toSafeRequestUrl } from '../http.ts';
import { writeNodeResponse } from '../node-http.ts';

/** Options for the explicit-HTTP Vite template plugin. */
export interface HttpAppOptions {
  /** Server entry file relative to the project root (default `server.ts`). */
  server?: string;
  /** Routes to preread/emit to `dist-public` when `Cache-Control: public` is exact. */
  prerender?: readonly string[];
  /** Server output directory relative to root (default `dist/server`). */
  outDir?: string;
}

const VITE_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROUTER_SOURCE_ALIASES: ReadonlyMap<string, string> = new Map([
  ['@openelement/router', path.resolve(VITE_DIR, '../index.ts')],
  ['@openelement/router/http', path.resolve(VITE_DIR, '../http.ts')],
]);

function trimSlashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) === 47) start++;
  while (end > start && value.charCodeAt(end - 1) === 47) end--;
  return value.slice(start, end);
}

function hasUnsafePathSegments(value: string): boolean {
  if (value.includes('\0') || value.includes('\\')) return true;
  return value.split('/').some((segment) => segment === '..');
}

function htmlOutputPath(routePath: string): string {
  if (routePath === '/') return 'index.html';
  if (routePath === '/404') return '404.html';
  if (!routePath.startsWith('/') || hasUnsafePathSegments(routePath)) {
    throw new Error(`[openElement] httpApp: unsafe prerender route ${JSON.stringify(routePath)}.`);
  }
  const clean = trimSlashes(routePath);
  return `${clean}/index.html`;
}

async function readBody(request: IncomingMessage): Promise<Buffer | undefined> {
  const method = (request.method ?? 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : undefined;
}

async function toFetchRequest(request: IncomingMessage, url: URL): Promise<Request> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const item of value) headers.append(name, item);
    else headers.set(name, value);
  }
  const body = await readBody(request);
  return new Request(url.href, {
    method: (request.method ?? 'GET').toUpperCase(),
    headers,
    ...(body !== undefined ? { body: new Uint8Array(body) } : {}),
  });
}

type FetchHandler = (request: Request) => Response | Promise<Response>;

function extractFetchHandler(module: Record<string, unknown>): FetchHandler {
  const app = module.default ?? module.handler ?? module;
  if (typeof app === 'function') return app as FetchHandler;
  if (app && typeof app === 'object') {
    const fetchFn = (app as { fetch?: unknown }).fetch;
    if (typeof fetchFn === 'function') {
      return (request: Request): Response | Promise<Response> =>
        (fetchFn as (req: Request) => Response | Promise<Response>).call(app, request);
    }
  }
  if (typeof module.fetch === 'function') return module.fetch as FetchHandler;
  throw new Error('[openElement] httpApp: server entry does not export a fetch handler.');
}

/**
 * Vite plugin for the explicit-HTTP starter template: runs the server entry in
 * dev and builds a WinterCG server bundle, prerendering declared routes only
 * when the response carries the exact `Cache-Control: public` sentinel.
 */
export function httpApp(options: HttpAppOptions = {}): Plugin {
  const serverRelative = options.server ?? 'server.ts';
  const outDirRelative = options.outDir ?? 'dist/server';
  let root = process.cwd();
  let serverFile = '';
  let prerendered = false;

  const prerender = async (): Promise<void> => {
    if (prerendered) return;
    prerendered = true;
    const routes = options.prerender ?? [];
    if (routes.length === 0) return;
    if (
      path.isAbsolute(outDirRelative) ||
      hasUnsafePathSegments(outDirRelative) ||
      outDirRelative.length === 0
    ) {
      throw new Error(
        `[openElement] httpApp: unsafe server outDir ${JSON.stringify(outDirRelative)}.`,
      );
    }
    const distServer = path.join(root, outDirRelative);
    const distPublic = path.join(root, 'dist-public');
    await mkdir(distPublic, { recursive: true });
    try {
      await cp(path.join(root, 'public'), distPublic, { recursive: true });
    } catch {
      // no public directory
    }
    const entryFile = path.join(distServer, 'index.js');
    await readFile(entryFile);
    const module = (await import(`${pathToFileURL(entryFile).href}?t=${Date.now()}`)) as Record<
      string,
      unknown
    >;
    const handler = extractFetchHandler(module);
    for (const route of routes) {
      if (!route.startsWith('/') || hasUnsafePathSegments(route)) {
        throw new Error(`[openElement] httpApp: unsafe prerender route ${JSON.stringify(route)}.`);
      }
      const request = new Request(new URL(route, 'http://openelement.local'), {
        method: 'GET',
        headers: { accept: 'text/html' },
      });
      const response = await handler(request);
      if (response.status !== 200) continue;
      if (response.headers.get('cache-control') !== 'public') continue;
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType && !contentType.toLowerCase().includes('text/html')) continue;
      const html = await response.text();
      const output = path.resolve(distPublic, htmlOutputPath(route));
      if (output !== distPublic && !output.startsWith(`${distPublic}${path.sep}`)) {
        throw new Error(`[openElement] httpApp: prerender output escaped dist-public.`);
      }
      await mkdir(path.dirname(output), { recursive: true });
      await writeFile(output, html, 'utf8');
    }
  };

  return {
    name: 'openelement:http-app',
    config(userConfig): Record<string, unknown> {
      root = path.resolve(userConfig.root ?? process.cwd());
      serverFile = path.resolve(root, serverRelative);
      const output = {
        entryFileNames: 'index.js',
        format: 'es',
      };
      const rollupOptions = { input: serverFile, output };
      return {
        appType: 'custom',
        build: {
          ssr: serverFile,
          outDir: outDirRelative,
          emptyOutDir: true,
          copyPublicDir: false,
          rollupOptions,
        },
        environments: {
          ssr: {
            build: {
              outDir: outDirRelative,
              emptyOutDir: true,
              copyPublicDir: false,
              ssr: true,
              rollupOptions,
            },
          },
        },
      };
    },
    configResolved(config): void {
      root = config.root;
      serverFile = path.resolve(root, serverRelative);
    },
    resolveId(source: string): string | null {
      return ROUTER_SOURCE_ALIASES.get(source) ?? null;
    },
    buildStart(): void {
      prerendered = false;
    },
    async buildApp(builder): Promise<void> {
      const ssr = builder.environments.ssr;
      if (!ssr) throw new Error('[openElement] httpApp: missing ssr build environment.');
      await builder.build(ssr);
    },
    async closeBundle(): Promise<void> {
      await prerender();
    },
    configureServer(server: ViteDevServer): (() => void) | void {
      let cached: FetchHandler | null = null;
      return (): void => {
        server.middlewares.use(
          async (
            request: IncomingMessage,
            response: ServerResponse,
            next: (error?: unknown) => void,
          ): Promise<void> => {
            try {
              const url = toSafeRequestUrl(request.url ?? '/', request.headers.host, 'localhost');
              if (!url) {
                await writeNodeResponse(
                  new Response('Bad Request', {
                    status: 400,
                    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
                  }),
                  response,
                );
                return;
              }
              const pathname = url.pathname;
              if (pathname.startsWith('/@') || pathname.startsWith('/node_modules/')) {
                next();
                return;
              }
              const loaded = await server.ssrLoadModule(serverFile);
              cached = extractFetchHandler(loaded as Record<string, unknown>);
              const fetchRequest = await toFetchRequest(request, url);
              const fetchResponse = await cached(fetchRequest);
              await writeNodeResponse(fetchResponse, response);
            } catch (error) {
              next(error);
            }
          },
        );
      };
    },
  };
}

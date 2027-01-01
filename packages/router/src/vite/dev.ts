import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ViteDevServer } from 'vite';
import type { DiscoveredProject } from '../route-discovery.ts';
import type { OpenElementManifest, PageRouteManifest } from '../runtime/server.ts';
import { withBasePath } from './transform.ts';
import type { ResolvedOpenElementOptions } from './options.ts';
import { FORM_ENHANCE_SOURCE, ISLAND_LOADER_SOURCE } from './transform.ts';

/** Context supplied by the main Vite plugin to the dev middleware. */
export interface DevMiddlewareContext {
  readonly server: ViteDevServer;
  readonly root: string;
  readonly options: ResolvedOpenElementOptions;
  readonly getDiscovery: () => Promise<DiscoveredProject>;
  readonly invalidateDiscovery: () => void;
}

const ASSET_EXTENSION =
  /\.(?:js|mjs|cjs|css|map|json|ico|png|jpe?g|gif|webp|avif|svg|woff2?|ttf|otf|txt|xml|webmanifest|wasm)$/i;

function toPosix(value: string): string {
  return value.replaceAll('\\', '/');
}

function devFsUrl(file: string): string {
  return `/@fs/${toPosix(file).replace(/^\/+/, '')}`;
}

async function readRequestBody(request: IncomingMessage): Promise<Buffer | undefined> {
  const method = (request.method ?? 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : undefined;
}

function buildDevManifest(
  discovery: DiscoveredProject,
  context: DevMiddlewareContext,
): OpenElementManifest {
  const routes: PageRouteManifest[] = [];
  for (const route of discovery.routes) {
    routes.push({
      path: route.path,
      file: route.relativeFile,
      isNotFound: route.isNotFound,
      render: route.render,
      stream: route.stream,
      module: () => context.server.ssrLoadModule(route.file),
    });
  }
  for (const route of discovery.virtualRoutes) {
    if (route.moduleId) {
      const moduleId = route.moduleId;
      routes.push({
        path: route.path,
        file: moduleId,
        isNotFound: route.isNotFound === true,
        render: route.render ?? 'static',
        stream: route.stream === true,
        ...(route.head ? { head: route.head } : {}),
        module: () => context.server.ssrLoadModule(moduleId),
      });
    } else if (route.handler) {
      routes.push({
        path: route.path,
        handler: route.handler,
        ...(route.head ? { head: route.head } : {}),
        isNotFound: route.isNotFound === true,
      });
    } else if (route.html !== undefined) {
      routes.push({
        path: route.path,
        html: route.html,
        ...(route.head ? { head: route.head } : {}),
        isNotFound: route.isNotFound === true,
      });
    }
  }
  const tailwindStylesheets =
    context.options.tailwind !== false
      ? [withBasePath(context.options.base, '/.openElement/tailwind.css?direct')]
      : [];
  return {
    routes,
    apiRoutes: discovery.apiRoutes.map((route) => ({
      path: route.path,
      file: route.relativeFile,
      methods: route.methods,
      module: () => context.server.ssrLoadModule(route.file),
    })),
    ...(discovery.layout
      ? { layout: () => context.server.ssrLoadModule(discovery.layout!.file) }
      : {}),
    ...(discovery.head
      ? { appHead: () => context.server.ssrLoadModule(discovery.head!.file) }
      : {}),
    ...(discovery.middleware
      ? { middleware: () => context.server.ssrLoadModule(discovery.middleware!.file) }
      : {}),
    siteHead: context.options.head,
    base: context.options.base,
    speculationRules: context.options.speculationRules,
    viewTransitions: context.options.viewTransitions,
    dev: true,
    devScripts: [{ src: '/@vite/client', type: 'module' }],
    globalStylesheets: tailwindStylesheets,
    resolveAssets: ({ islands, formEnhanced }) => {
      const registry: Record<string, string> = {};
      for (const usage of islands) {
        registry[usage.tag] = devFsUrl(usage.moduleId);
      }
      return {
        stylesheets: [],
        ...(Object.keys(registry).length > 0
          ? { islandLoader: { src: devFsUrl(ISLAND_LOADER_SOURCE), registry } }
          : {}),
        ...(formEnhanced ? { formEnhanceScript: devFsUrl(FORM_ENHANCE_SOURCE) } : {}),
      };
    },
    ...(context.options.middleware.corsOrigin !== undefined
      ? { corsOrigin: context.options.middleware.corsOrigin }
      : {}),
  };
}

async function sendResponse(response: Response, res: ServerResponse): Promise<void> {
  res.statusCode = response.status;
  res.statusMessage = response.statusText;
  response.headers.forEach((value, name) => {
    res.setHeader(name, value);
  });
  if (!response.body) {
    res.end();
    return;
  }
  for await (const chunk of response.body) {
    res.write(Buffer.from(chunk));
  }
  res.end();
}

/** Create the Connect middleware that serves SSR pages and API routes in dev. */
export function createDevMiddleware(
  context: DevMiddlewareContext,
): (
  request: IncomingMessage,
  response: ServerResponse,
  next: (error?: unknown) => void,
) => Promise<void> {
  let cachedDiscovery: DiscoveredProject | null = null;
  let cachedManifest: OpenElementManifest | null = null;
  let cachedHandler: ((request: Request) => Promise<Response>) | null = null;

  return async (request, response, next): Promise<void> => {
    try {
      const rawUrl = request.url ?? '/';
      let url: URL;
      try {
        url = new URL(rawUrl, `http://${request.headers.host ?? 'localhost'}`);
      } catch {
        next();
        return;
      }
      const pathname = url.pathname;
      if (
        pathname.startsWith('/@') ||
        pathname.startsWith('/node_modules/') ||
        pathname.startsWith('/__vite') ||
        ASSET_EXTENSION.test(pathname)
      ) {
        next();
        return;
      }
      const discovery = await context.getDiscovery();
      if (discovery !== cachedDiscovery || !cachedManifest || !cachedHandler) {
        cachedDiscovery = discovery;
        cachedManifest = buildDevManifest(discovery, context);
        const { createOpenElementHandler } = await import('../runtime/server.ts');
        cachedHandler = createOpenElementHandler(cachedManifest);
      }
      const headers = new Headers();
      for (const [name, value] of Object.entries(request.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
          for (const item of value) headers.append(name, item);
        } else {
          headers.set(name, value);
        }
      }
      const body = await readRequestBody(request);
      const method = (request.method ?? 'GET').toUpperCase();
      const fetchRequest = new Request(url.href, {
        method,
        headers,
        ...(body !== undefined ? { body: new Uint8Array(body) } : {}),
      });
      const fetchResponse = await cachedHandler(fetchRequest);
      await sendResponse(fetchResponse, response);
    } catch (error) {
      next(error);
    }
  };
}

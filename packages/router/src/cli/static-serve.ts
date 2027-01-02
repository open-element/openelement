import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { constants } from 'node:fs';
import { mkdir, open, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { OpenElementError } from '@openelement/protocol/errors';
import { toSafeRequestUrl } from '../http.ts';
import { writeNodeResponse } from '../node-http.ts';

/** Fetch handler type accepted by the static/dynamic server. */
export type FetchHandler = (request: Request) => Response | Promise<Response>;

/** Result of resolving a URL pathname to a static file. */
export type StaticLookup =
  | { readonly kind: 'file'; readonly file: string }
  | { readonly kind: 'missing' }
  | { readonly kind: 'error'; readonly status: 400 | 403 };

const CONTENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
});

/** Content-Type for a static file extension. */
export function contentTypeFor(file: string): string {
  return CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/** True when `target` is the root itself or lies inside it. */
export function isWithinRoot(realRoot: string, target: string): boolean {
  const prefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
  return target === realRoot || target.startsWith(prefix);
}

function decodePath(pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const segments = decoded.split('/');
  if (segments.some((segment) => segment === '..')) return null;
  return decoded;
}

/**
 * Resolve a raw URL pathname to a file under `rootDir` with one realpath
 * containment guard that blocks `..` traversal and symlink escapes.
 */
export async function resolveStaticFile(rootDir: string, pathname: string): Promise<StaticLookup> {
  const decoded = decodePath(pathname);
  if (decoded === null) return { kind: 'error', status: 400 };
  let realRoot: string;
  try {
    realRoot = await realpath(rootDir);
  } catch {
    return { kind: 'missing' };
  }
  const trimmed = decoded.replace(/^\/+/, '');
  const candidates: string[] = [];
  if (trimmed === '') {
    candidates.push('index.html');
  } else if (decoded.endsWith('/')) {
    candidates.push(`${trimmed}index.html`);
  } else {
    candidates.push(trimmed, `${trimmed}.html`, `${trimmed}/index.html`);
  }
  const realRootPrefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
  for (const candidate of candidates) {
    const resolved = path.resolve(realRoot, candidate);
    if (!resolved.startsWith(realRootPrefix)) return { kind: 'error', status: 403 };
    let realFile: string;
    try {
      realFile = await realpath(resolved);
    } catch {
      continue;
    }
    if (!realFile.startsWith(realRootPrefix)) return { kind: 'error', status: 403 };
    try {
      const info = await stat(realFile);
      if (info.isFile()) return { kind: 'file', file: realFile };
    } catch {
      continue;
    }
  }
  return { kind: 'missing' };
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function readContainedFile(file: string): Promise<Uint8Array> {
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  const handle = await open(file, flags);
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new OpenElementError('OE_ROUTER_STATIC_PATH_TRAVERSAL', 'Not a file');
    return new Uint8Array(await handle.readFile());
  } finally {
    await handle.close();
  }
}

/** Serve a static file from `rootDir`, or return null when unmatched. */
export async function serveStatic(
  rootDir: string,
  pathname: string,
  method: string = 'GET',
): Promise<Response | null> {
  const upper = method.toUpperCase();
  if (upper !== 'GET' && upper !== 'HEAD') return null;
  const lookup = await resolveStaticFile(rootDir, pathname);
  if (lookup.kind === 'error') {
    return new Response(lookup.status === 400 ? 'Bad Request' : 'Forbidden', {
      status: lookup.status,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  if (lookup.kind === 'missing') return null;
  let bytes: Uint8Array;
  try {
    bytes = await readContainedFile(lookup.file);
  } catch {
    return null;
  }
  return new Response(upper === 'HEAD' ? null : toArrayBuffer(bytes), {
    status: 200,
    headers: {
      'Content-Type': contentTypeFor(lookup.file),
      'Content-Length': String(bytes.byteLength),
      'Cache-Control': 'public, max-age=0, must-revalidate',
    },
  });
}

/** Options for {@link createStaticServerHandler}. */
export interface StaticServerHandlerOptions {
  readonly distPublic: string;
  readonly fetchHandler?: FetchHandler | null;
}

/** Compose static file serving with dynamic SSR/API fallback. */
export function createStaticServerHandler(
  options: StaticServerHandlerOptions,
): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD') {
      const staticResponse = await serveStatic(options.distPublic, url.pathname, method);
      if (staticResponse) return staticResponse;
    }
    if (options.fetchHandler) return options.fetchHandler(request);
    return new Response('Not Found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  };
}

async function loadBuiltServerHandler(root: string): Promise<FetchHandler | null> {
  const candidates = [
    path.join(root, 'dist/server/entry.js'),
    path.join(root, 'dist/server/index.js'),
  ];
  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      if (!info.isFile()) continue;
    } catch {
      continue;
    }
    const module = (await import(`${pathToFileURL(candidate).href}?t=${Date.now()}`)) as Record<
      string,
      unknown
    >;
    const app = module.default ?? module.handler ?? module.fetch ?? module;
    if (typeof app === 'function') return app as FetchHandler;
    if (app && typeof app === 'object') {
      const fetchFn = (app as { fetch?: unknown }).fetch;
      if (typeof fetchFn === 'function') {
        return (request: Request): Response | Promise<Response> =>
          (fetchFn as FetchHandler).call(app, request);
      }
    }
  }
  return null;
}

async function readNodeBody(request: IncomingMessage): Promise<Uint8Array | undefined> {
  const method = (request.method ?? 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return chunks.length > 0 ? new Uint8Array(Buffer.concat(chunks)) : undefined;
}

/** Options for {@link startStaticServer}. */
export interface StartStaticServerOptions {
  readonly root?: string;
  readonly distPublic?: string;
  readonly port?: number;
  readonly host?: string;
  readonly fetchHandler?: FetchHandler | null;
}

/** Live server handle returned by {@link startStaticServer}. */
export interface RunningServer {
  readonly server: Server;
  readonly port: number;
  readonly host: string;
  readonly url: string;
  close(): Promise<void>;
}

/** Start the Node runtime: static `dist-public/` + built server entry fallback. */
export async function startStaticServer(
  options: StartStaticServerOptions = {},
): Promise<RunningServer> {
  const root = path.resolve(options.root ?? process.cwd());
  const distPublic = path.resolve(options.distPublic ?? path.join(root, 'dist-public'));
  await mkdir(distPublic, { recursive: true });
  const fetchHandler =
    options.fetchHandler !== undefined ? options.fetchHandler : await loadBuiltServerHandler(root);
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 3000;
  let actualPort = requestedPort;

  const server = createServer((request: IncomingMessage, response: ServerResponse): void => {
    void (async (): Promise<void> => {
      try {
        const rawUrl = request.url ?? '/';
        const url = toSafeRequestUrl(rawUrl, request.headers.host, `${host}:${actualPort}`);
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
        const queryIndex = rawUrl.indexOf('?');
        const rawPath = queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex);
        const method = request.method ?? 'GET';
        if (method.toUpperCase() === 'GET' || method.toUpperCase() === 'HEAD') {
          const staticResponse = await serveStatic(distPublic, rawPath, method);
          if (staticResponse) {
            await writeNodeResponse(staticResponse, response);
            return;
          }
        }
        if (!fetchHandler) {
          await writeNodeResponse(
            new Response('Not Found', {
              status: 404,
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            }),
            response,
          );
          return;
        }
        const headers = new Headers();
        for (const [name, value] of Object.entries(request.headers)) {
          if (value === undefined) continue;
          if (Array.isArray(value)) for (const item of value) headers.append(name, item);
          else headers.set(name, value);
        }
        const body = await readNodeBody(request);
        const fetchRequest = new Request(url.href, {
          method: method.toUpperCase(),
          headers,
          ...(body !== undefined ? { body: toArrayBuffer(body) } : {}),
        });
        const fetchResponse = await fetchHandler(fetchRequest);
        await writeNodeResponse(fetchResponse, response);
      } catch {
        if (!response.headersSent) {
          response.statusCode = 500;
          response.setHeader('Content-Type', 'text/plain; charset=utf-8');
        }
        response.end('Internal Server Error');
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : requestedPort;
  actualPort = port;
  return {
    server,
    port,
    host,
    url: `http://${host}:${port}`,
    close(): Promise<void> {
      return new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}

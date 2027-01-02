/**
 * Non-root-base fixture server (clean-slate).
 *
 * Node `http` bridge around the public static-serve handler from
 * `packages/router/src/cli/static-serve.ts` (`createStaticServerHandler`). It
 * serves the clean build's `dist-public/` tree (falling back to `--dir` when a
 * caller points directly at a public tree) with the configured base prefix
 * stripped before resolution, and delegates misses to the generated
 * `dist/server/entry.js` fetch handler.
 *
 * Cache headers come from `dist/publish-manifest.json` (the build's published
 * cache contract: content-addressed assets are immutable, HTML/public files
 * revalidate). Response bodies are streamed chunk by chunk and errors never
 * leak diagnostics into the body.
 *
 * Usage: node server.ts --port 4181 --dir ../dist --base /sub
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import {
  createStaticServerHandler,
  type FetchHandler,
} from '../../../../packages/router/src/cli/static-serve.ts';

const args: Record<string, string> = {};
const cliArgs = process.argv.slice(2);
for (let i = 0; i < cliArgs.length; i += 2) {
  if (cliArgs[i]?.startsWith('--')) args[cliArgs[i]!.slice(2)] = cliArgs[i + 1] ?? '';
}

const PORT = Number(args.port ?? '4181');
const BUILD_DIR = resolve(process.cwd(), args.dir ?? '../dist');
const SIBLING_PUBLIC = join(dirname(BUILD_DIR), 'dist-public');
const DIST_PUBLIC = existsSync(join(SIBLING_PUBLIC, 'index.html')) ? SIBLING_PUBLIC : BUILD_DIR;
const BASE_RAW = args.base ?? '/sub';
const BASE = BASE_RAW === '/' ? '' : BASE_RAW.replace(/\/+$/, '');

async function loadBuiltFetchHandler(root: string): Promise<FetchHandler | null> {
  for (const candidate of [join(root, 'server/entry.js'), join(root, 'server/index.js')]) {
    try {
      if (!statSync(candidate).isFile()) continue;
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

/** Read the build's published cache contract (`path -> cacheControl`). */
function readCacheManifest(root: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const manifestPath of [
    join(root, 'publish-manifest.json'),
    join(dirname(root), 'publish-manifest.json'),
  ]) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
        files?: Array<{ path?: unknown; cacheControl?: unknown }>;
      };
      for (const file of manifest.files ?? []) {
        if (typeof file.path === 'string' && typeof file.cacheControl === 'string') {
          out.set(file.path, file.cacheControl);
        }
      }
      if (out.size > 0) break;
    } catch {
      // try the next candidate
    }
  }
  return out;
}

const cacheManifest = readCacheManifest(BUILD_DIR);

function cacheControlFor(pathname: string): string | null {
  const trimmed = pathname.replace(/^\/+/, '');
  const candidates =
    trimmed.length === 0
      ? ['index.html']
      : pathname.endsWith('/')
        ? [`${trimmed}index.html`]
        : [trimmed, `${trimmed}.html`, `${trimmed}/index.html`];
  for (const candidate of candidates) {
    const value = cacheManifest.get(candidate);
    if (value !== undefined) return value;
  }
  return null;
}

const serverEntry = await loadBuiltFetchHandler(BUILD_DIR);
const staticHandler = createStaticServerHandler({
  distPublic: DIST_PUBLIC,
  fetchHandler: serverEntry,
});

const httpServer = createServer((nodeRequest, nodeResponse) => {
  void (async () => {
    try {
      const url = new URL(
        nodeRequest.url ?? '/',
        `http://${nodeRequest.headers.host ?? 'localhost'}`,
      );
      if (BASE && url.pathname !== BASE && !url.pathname.startsWith(`${BASE}/`)) {
        nodeResponse.statusCode = 404;
        nodeResponse.setHeader('Content-Type', 'text/plain; charset=utf-8');
        nodeResponse.end('Not Found');
        return;
      }
      const strippedPathname = BASE
        ? url.pathname === BASE
          ? '/'
          : url.pathname.slice(BASE.length)
        : url.pathname;
      const requestUrl = new URL(`${strippedPathname}${url.search}`, url.origin);

      const headers = new Headers();
      for (const [name, value] of Object.entries(nodeRequest.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) {
          for (const item of value) headers.append(name, item);
        } else {
          headers.set(name, value);
        }
      }
      const method = (nodeRequest.method ?? 'GET').toUpperCase();
      let body: ArrayBuffer | undefined;
      if (method !== 'GET' && method !== 'HEAD') {
        const chunks: Buffer[] = [];
        for await (const chunk of nodeRequest) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
        }
        if (chunks.length > 0) {
          const bytes = Buffer.concat(chunks);
          body = bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ) as ArrayBuffer;
        }
      }
      const request = new Request(requestUrl, {
        method,
        headers,
        ...(body !== undefined ? { body } : {}),
      });
      const response = await staticHandler(request);
      const cacheControl = response.ok ? cacheControlFor(strippedPathname) : null;
      let result = response;
      if (cacheControl !== null) {
        const responseHeaders = new Headers(response.headers);
        responseHeaders.set('Cache-Control', cacheControl);
        result = new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers: responseHeaders,
        });
      }
      nodeResponse.statusCode = result.status;
      if (result.statusText) nodeResponse.statusMessage = result.statusText;
      result.headers.forEach((value, key) => nodeResponse.setHeader(key, value));
      if (result.body) {
        for await (const chunk of result.body) nodeResponse.write(Buffer.from(chunk));
      }
      nodeResponse.end();
    } catch (error) {
      // The response body never carries error text or stacks: the fixture is
      // an e2e server, but the habit is the product's. Diagnostics stay in
      // the server log.
      console.error('[base-path fixture] request failed:', error);
      if (!nodeResponse.headersSent) {
        nodeResponse.statusCode = 500;
        nodeResponse.setHeader('Content-Type', 'text/plain; charset=utf-8');
      }
      nodeResponse.end('Internal Server Error');
    }
  })();
}).listen(PORT, '127.0.0.1', () => {
  console.log(
    `base-path fixture server -> http://127.0.0.1:${PORT}${BASE || '/'} (root: ${DIST_PUBLIC})`,
  );
});

const shutdown = () => {
  httpServer.closeAllConnections();
  httpServer.close(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

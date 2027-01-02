/**
 * Shared static file server for smoke tooling (#788).
 *
 * Serves a built output directory over HTTP with content-type mapping and
 * production candidate-path fallback (`.html` pretty URLs and directory
 * indexes). Path traversal (`..`, NUL) is rejected with 403.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { contentTypeFor, resolveStaticFile } from '../../packages/router/src/cli/static-serve.ts';

interface StaticServer {
  origin: string;
  close(): Promise<void>;
}

export function contentType(path: string): string {
  return contentTypeFor(path);
}

const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const REVALIDATE_CACHE_CONTROL = 'no-cache';
const CONTENT_HASHED_ASSET_RE =
  /(?:^|\/)(?:client\/(?:assets|islands)|assets)\/(?:[^/]*-[0-9a-zA-Z_-]{8,}|[0-9a-f]{12})\.[^/]+$/;

function cacheControlFor(filePath: string): string {
  return CONTENT_HASHED_ASSET_RE.test(filePath.replaceAll('\\', '/'))
    ? IMMUTABLE_CACHE_CONTROL
    : REVALIDATE_CACHE_CONTROL;
}

/**
 * Single-range `Range: bytes=a-b` support. Media scrubbing (video.currentTime
 * seeks) requires a seekable resource: without 206 responses the browser
 * media stack reports `seekable.length === 0` and ignores every seek. Real
 * static hosts all support ranges — the test server must match them.
 */
function respondWithRange(
  body: Uint8Array<ArrayBuffer>,
  filePath: string,
  rangeHeader: string | undefined,
): Response {
  const headers: Record<string, string> = {
    'content-type': contentType(filePath),
    'accept-ranges': 'bytes',
    'cache-control': cacheControlFor(filePath),
    'x-content-type-options': 'nosniff',
  };
  const match = rangeHeader?.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (match[1] === '' && match[2] === '')) {
    return new Response(body, { headers });
  }
  const size = body.byteLength;
  const start = match[1] === '' ? Math.max(0, size - Number(match[2])) : Number(match[1]);
  const end = match[1] !== '' && match[2] !== '' ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start > end || start >= size) {
    return new Response('Range not satisfiable', {
      status: 416,
      headers: { 'content-range': `bytes */${size}` },
    });
  }
  return new Response(body.subarray(start, end + 1), {
    status: 206,
    headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}` },
  });
}

async function readCandidate(
  root: string,
  pathname: string,
  rangeHeader: string | undefined,
): Promise<Response | null> {
  const lookup = await resolveStaticFile(root, pathname);
  if (lookup.kind === 'error') {
    return new Response(lookup.status === 400 ? 'Bad Request' : 'Forbidden', {
      status: lookup.status,
    });
  }
  if (lookup.kind === 'missing') return null;
  try {
    const bytes = await readFile(lookup.file);
    const body = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    return respondWithRange(new Uint8Array(body), lookup.file, rangeHeader);
  } catch {
    return null;
  }
}

interface ServeStaticOptions {
  /** Preferred port; defaults to 0 (OS-assigned). */
  port?: number;
}

/**
 * Try to find an available loopback port starting from `preferred`. Throws
 * when every candidate is occupied — returning the occupied `preferred` port
 * only moves the EADDRINUSE to the caller, disguised as a usable answer.
 */
export async function findPort(preferred: number, maxAttempts = 20): Promise<number> {
  for (let port = preferred; port < preferred + maxAttempts; port++) {
    if (await portFree(port)) return port;
  }
  throw new Error(
    `static server: no free loopback port in [${preferred}, ${preferred + maxAttempts})`,
  );
}

/** Bind-and-close probe: `true` when the loopback port accepts a listener. */
function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('listening', () => {
      probe.close(() => resolve(true));
    });
    probe.once('error', () => resolve(false));
    probe.listen({ port, host: '127.0.0.1' });
  });
}

async function serveNodeRequest(
  root: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const method = (request.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD' });
      response.end();
      return;
    }
    const result = await readCandidate(root, url.pathname, request.headers.range);
    if (!result) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Not found');
      return;
    }
    const headers: Record<string, string> = {};
    result.headers.forEach((value, key) => {
      headers[key] = value;
    });
    response.writeHead(result.status, headers);
    if (method === 'HEAD' || !result.body) {
      response.end();
      return;
    }
    const arrayBuffer = await result.arrayBuffer();
    response.end(Buffer.from(arrayBuffer));
  } catch {
    if (!response.headersSent)
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Internal error');
  }
}

/**
 * Bind a loopback HTTP server serving the static tree at `root`.
 */
export function serveStatic(root: string, options: ServeStaticOptions = {}): Promise<StaticServer> {
  return new Promise((resolve, reject) => {
    const server: Server = createServer((request, response) => {
      void serveNodeRequest(root, request, response);
    });
    server.once('listening', () => {
      const addr = server.address();
      if (addr === null || typeof addr === 'string') {
        reject(new Error('static server: loopback listener has no port'));
        return;
      }
      resolve({
        origin: `http://127.0.0.1:${addr.port}`,
        close: () =>
          new Promise<void>((resolveClose, rejectClose) => {
            server.close((error) => (error ? rejectClose(error) : resolveClose()));
            server.closeAllConnections();
          }),
      });
    });
    server.once('error', reject);
    server.listen({ port: options.port ?? 0, host: '127.0.0.1' });
  });
}

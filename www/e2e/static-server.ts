/**
 * Cloudflare-Pages-like static server for the www E2E suite.
 *
 * Unlike the shared smoke server, this one models the deployment contract the
 * site actually ships:
 *
 *   - `_headers` is applied to every response (CSP, security headers and the
 *     per-path Cache-Control rules), so the browser tests exercise the real
 *     CSP and cache policy instead of a permissive localhost default;
 *   - a missing path answers with the top-level `404.html` document and a
 *     real 404 status (and `/404.html` itself is a 404, never a 200 page);
 *   - the served root is the finalized `dist-public` tree.
 *
 * `upgrade-insecure-requests` is dropped for the local HTTP origin only: the
 * directive is meaningful on Cloudflare's HTTPS edge and would otherwise
 * rewrite every localhost subresource to https://.
 *
 * Usage:
 *   node e2e/static-server.ts --port 4174 --dir dist-public
 */

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import process from 'node:process';
import { contentTypeFor, resolveStaticFile } from '../../packages/router/src/cli/static-serve.ts';
import { findPort } from '../../tools/lib/static-server.ts';

const args: Record<string, string> = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) args[argv[i].slice(2)] = argv[i + 1] ?? '';
}

const PORT = Number(args.port ?? '4174');
const ROOT = args.dir ?? 'dist-public';

interface HeaderRule {
  readonly pattern: string;
  readonly headers: readonly [string, string][];
}

function parseHeaders(source: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  let current: { pattern: string; headers: [string, string][] } | undefined;
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('/')) {
      current = { pattern: line, headers: [] };
      rules.push(current);
      continue;
    }
    const colon = line.indexOf(':');
    if (colon === -1 || !current) continue;
    current.headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  }
  return rules;
}

function patternMatches(pattern: string, pathname: string): boolean {
  if (pattern === '/*') return true;
  if (pattern.endsWith('/*')) return pathname.startsWith(pattern.slice(0, -1));
  if (!pattern.includes('*')) return pathname === pattern;
  const source = pattern
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp('^' + source + '$').test(pathname);
}

const headerRules = parseHeaders(await readFile(join(ROOT, '_headers'), 'utf8').catch(() => ''));

/** Parse Cloudflare's `_redirects` (source destination [status]) for local E2E. */
async function parseRedirects(): Promise<Map<string, string>> {
  const redirects = new Map<string, string>();
  const source = await readFile(join(ROOT, '_redirects'), 'utf8').catch(() => '');
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const [from, to] = line.split(/\s+/);
    if (from && to) redirects.set(from, to);
  }
  return redirects;
}

const redirects = await parseRedirects();

function applyHeaders(pathname: string, headers: Headers): void {
  for (const rule of headerRules) {
    if (!patternMatches(rule.pattern, pathname)) continue;
    for (const [name, value] of rule.headers) {
      if (name.toLowerCase() === 'content-security-policy') {
        headers.set(name, value.replace(/\s*upgrade-insecure-requests\s*;?/i, ' ').trim());
      } else {
        headers.set(name, value);
      }
    }
  }
}

async function staticResponse(pathname: string): Promise<Response | null> {
  const lookup = await resolveStaticFile(ROOT, pathname);
  if (lookup.kind === 'error') {
    return new Response(lookup.status === 400 ? 'Bad Request' : 'Forbidden', {
      status: lookup.status,
      headers: { 'content-type': 'text/plain; charset=UTF-8' },
    });
  }
  if (lookup.kind === 'missing') return null;
  const body = await readFile(lookup.file);
  return new Response(new Uint8Array(body.buffer, body.byteOffset, body.byteLength), {
    status: basename(lookup.file) === '404.html' ? 404 : 200,
    headers: {
      'content-type': contentTypeFor(lookup.file),
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
    },
  });
}

async function errorDocument(pathname: string): Promise<Response> {
  const first = pathname.split('/').filter(Boolean)[0];
  const candidates = first ? [`/${first}/404.html`, '/404.html'] : ['/404.html'];
  for (const candidate of candidates) {
    const response = await staticResponse(candidate);
    if (response?.status === 404) return response;
  }
  return new Response('Not found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=UTF-8' },
  });
}

const port = await findPort(PORT);
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const redirect = redirects.get(url.pathname);
    if (redirect) {
      const headers: HeadersInit = {
        location: redirect,
        'cache-control': 'public, max-age=0, must-revalidate',
      };
      response.writeHead(301, headers);
      response.end();
      return;
    }
    let result = await staticResponse(url.pathname);
    if (!result) result = await errorDocument(url.pathname);
    const headers = new Headers(result.headers);
    applyHeaders(url.pathname, headers);
    response.writeHead(result.status, Object.fromEntries(headers.entries()));
    response.end(Buffer.from(await result.arrayBuffer()));
  } catch {
    response.writeHead(500, { 'content-type': 'text/plain; charset=UTF-8' });
    response.end('Internal error');
  }
});

await new Promise<void>((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, '127.0.0.1', () => resolve());
});
console.log(`E2E static server listening on http://127.0.0.1:${port}`);

const orphanWatch = setInterval(() => {
  if (process.ppid !== 1) return;
  clearInterval(orphanWatch);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1_000).unref();
}, 1_000);
orphanWatch.unref();

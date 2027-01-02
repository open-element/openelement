/**
 * App-flow-native fixture server.
 *
 * Serves the clean-slate build output: static files from `dist-public/`
 * (index.html, prerendered routes, client assets) and dynamic requests through
 * the generated `dist/server/entry.js` fetch handler. The shared adapter source
 * (`cli/static-serve.ts`) owns the static lookup and Node runtime rules so the
 * fixture cannot drift from the real CLI server.
 *
 * `/__wire/last` and `/__wire/reset` expose the raw POST /tuple-probes request
 * observed over HTTP before the framework parses it (effective-tuple parity).
 *
 * Usage:
 *   node server.ts --port 4280 --dir ../dist
 */

import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import {
  createStaticServerHandler,
  startStaticServer,
  type FetchHandler,
} from '../../../../packages/router/src/cli/static-serve.ts';

const args: Record<string, string> = {};
const cliArgs = process.argv.slice(2);
for (let i = 0; i < cliArgs.length; i += 2) {
  if (cliArgs[i]?.startsWith('--')) args[cliArgs[i]!.slice(2)] = cliArgs[i + 1] ?? '';
}

const PORT = Number(args.port ?? '4280');
const distArg = args.dir ?? '../dist';
const distRoot = path.resolve(process.cwd(), distArg);
const projectRoot = path.basename(distRoot) === 'dist' ? path.dirname(distRoot) : distRoot;
const distPublic = path.join(projectRoot, 'dist-public');
const entryPath = path.join(projectRoot, 'dist/server/entry.js');

interface BuiltEntry {
  default?: FetchHandler | { fetch?: FetchHandler };
  fetch?: FetchHandler;
  handler?: FetchHandler;
}

const entryModule = (await import(
  `${pathToFileURL(entryPath).href}?t=${Date.now()}`
)) as BuiltEntry;
const loaded = entryModule.default;
const entryHandler: FetchHandler =
  typeof loaded === 'function'
    ? loaded
    : (entryModule.fetch ?? entryModule.handler ?? loaded?.fetch)!;
if (typeof entryHandler !== 'function') {
  throw new Error(`Built server entry ${entryPath} does not export a fetch handler.`);
}
const serveApp = createStaticServerHandler({ distPublic, fetchHandler: entryHandler });

interface WireRecord {
  method: string;
  url: string;
  contentType: string;
  enhanceHeader: string | null;
  rawBody: string;
}

let lastSubmission: WireRecord | null = null;

const fetchHandler: FetchHandler = async (request) => {
  const url = new URL(request.url);
  if (url.pathname === '/__wire/last') return Response.json({ last: lastSubmission });
  if (url.pathname === '/__wire/reset') {
    lastSubmission = null;
    return new Response('ok');
  }
  if (request.method === 'POST' && url.pathname.startsWith('/tuple-probes')) {
    const rawBody = await request.clone().text();
    lastSubmission = {
      method: request.method,
      url: request.url,
      contentType: request.headers.get('content-type') ?? '',
      enhanceHeader: request.headers.get('x-openelement-enhance'),
      rawBody,
    };
  }
  return serveApp(request);
};

const running = await startStaticServer({
  root: projectRoot,
  distPublic,
  port: PORT,
  host: '127.0.0.1',
  fetchHandler,
});

const shutdown = (): void => {
  if (typeof running.server.closeAllConnections === 'function') {
    running.server.closeAllConnections();
  }
  void running.close().finally(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

console.log(
  `app-flow-native fixture server -> ${running.url} (public: ${distPublic}, entry: ${entryPath})`,
);

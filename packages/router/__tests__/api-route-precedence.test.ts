import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';

const repo = join(import.meta.dirname!, '../../..');
const cli = join(repo, 'packages/router/src/cli/cli.ts');

let root: string;

const response = `(name) => new Response(name, { headers: { 'X-Route': name } })`;

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'oe-api-route-precedence-')));
  await mkdir(join(root, 'node_modules/@openelement'), { recursive: true });
  for (const [source, target] of [
    ['packages/router', '@openelement/router'],
    ['packages/element', '@openelement/element'],
    ['node_modules/vite', 'vite'],
    ['packages/router/node_modules/hono', 'hono'],
  ]) {
    await symlink(join(repo, source), join(root, 'node_modules', target), 'junction');
  }
  await writeFile(join(root, 'package.json'), '{"type":"module"}');
  await writeFile(
    join(root, 'vite.config.ts'),
    "import { openElement } from '@openelement/router/vite'; export default { plugins: [openElement()] };",
  );
  const routes = {
    // A dynamic page makes the CLI retain the request-time server artifact.
    'index.tsx': `import { definePage } from '@openelement/router';
      export function Home() { return <p>Fixture</p>; }
      export default definePage(Home, { renderIntent: { mode: "dynamic" } });`,
    'api/new.ts': `const response = ${response}; export default { GET: () => response('static') };`,
    'api/[id].ts': `const response = ${response}; export default ({ request, params }) =>
      response(params.id === 'new' ? 'dynamic' : request.method + ':' + params.id + ':' + new URL(request.url).searchParams.get('q'));`,
    'api/[...rest].ts': `const response = ${response}; export default { GET: (_req, { params }) => response(params.rest) };`,
    'api/stream.ts': `let cancellations = 0;
      export default ({ request }) => {
        if (request.method === 'GET') return new Response(String(cancellations));
        return new Response(new ReadableStream({
          cancel() { cancellations++; }
        }), { status: 202, headers: { 'X-Route': 'stream' } });
      };`,
    'api/context.ts': `export default ({ env, platform }) =>
      Response.json([env.FIXTURE, typeof platform?.waitUntil]);`,
    'api/reverse/new.ts': `const response = ${response}; export default ({ request }) => response(request.method + ':static');`,
    'api/reverse/[id].ts': `const response = ${response}; export default {
      GET: (_req, { params }) => response(params.id),
      HEAD: () => response('explicit-head'),
      POST: (_req, _context, next) => next()
    };`,
    'api/control/new.ts': `const response = ${response}; export default { GET: () => response('static') };`,
    'api/control/[id].ts': `const response = ${response}; export default { GET: () => response('dynamic') };`,
    'api/tie/[first]/fixed.ts': `const response = ${response}; export default { GET: () => response('first') };`,
    'api/tie/fixed/[last].ts': `const response = ${response}; export default () => response('last');`,
  };
  await Promise.all(
    Object.entries(routes).map(async ([file, source]) => {
      const target = join(root, 'app/routes', file);
      await mkdir(join(target, '..'), { recursive: true });
      await writeFile(target, source);
    }),
  );
  // Spec 01: global middleware lives at `app/middleware.ts` (`_middleware.ts` in
  // `app/routes/` is `OE-MIGRATE-001`).
  await mkdir(join(root, 'app'), { recursive: true });
  await writeFile(
    join(root, 'app/middleware.ts'),
    `export default async (_request, next) => {
      const response = await next();
      response.headers.set('X-Fixture', 'middleware');
      return response;
    };`,
  );
});

afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

async function httpPort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing loopback port');
  server.close();
  await once(server, 'close');
  return address.port;
}

function launch(command: string, args: string[], env?: NodeJS.ProcessEnv) {
  const child = spawn(command, args, { cwd: root, env });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  child.on('error', (error) => (output += String(error)));
  const closed = new Promise<number | null>((resolve) => child.once('close', resolve));
  return {
    closed,
    output: () => output,
    stop: async () => {
      if (child.pid && child.exitCode === null && child.signalCode === null) child.kill();
      await closed;
    },
  };
}

async function launchWorkerd(workerd: string, port: number) {
  await writeFile(
    join(root, 'worker.js'),
    `import dispatch from './dist/server/index.js';
     export default { fetch(req, env, platform) { return dispatch({ req, env, platform }); } };`,
  );
  const modules = [
    'worker.js',
    'dist/server/index.js',
    'dist/server/entry.js',
    'dist/server/client-assets.js',
  ];
  await writeFile(
    join(root, 'workerd.capnp'),
    `using Workerd = import "/workerd/workerd.capnp";
     const config :Workerd.Config = (
       services = [(name = "fixture", worker = (
         compatibilityDate = "2026-08-16",
         compatibilityFlags = ["nodejs_compat"],
         bindings = [(name = "FIXTURE", text = "worker-binding")],
         modules = [${modules.map((name) => `(name = "${name}", esModule = embed "${name}")`).join(', ')}],
       ))],
       sockets = [(name = "http", http = (), service = "fixture")],
     );`,
  );
  return launch(workerd, ['serve', 'workerd.capnp', '--socket-addr', `http=127.0.0.1:${port}`]);
}

const cases = [
  ['GET', '/api/new', 200, null, 'static', 'static'],
  ['HEAD', '/api/new', 200, null, 'static', ''],
  ['POST', '/api/new', 405, 'GET, HEAD', null, 'Method Not Allowed'],
  ['GET', '/api/control/new', 200, null, 'static', 'static'],
  ['HEAD', '/api/control/new', 200, null, 'static', ''],
  ['POST', '/api/control/new', 405, 'GET, HEAD', null, 'Method Not Allowed'],
  ['GET', '/api/hello?q=search', 200, null, 'GET:hello:search', 'GET:hello:search'],
  ['HEAD', '/api/hello?q=search', 200, null, 'HEAD:hello:search', ''],
  ['POST', '/api/hello?q=search', 200, null, 'POST:hello:search', 'POST:hello:search'],
  ['PATCH', '/api/hello?q=search', 200, null, 'PATCH:hello:search', 'PATCH:hello:search'],
  ['GET', '/api/a/b', 200, null, 'a/b', 'a/b'],
  ['POST', '/api/a/b', 405, 'GET, HEAD', null, 'Method Not Allowed'],
  ['GET', '/api/reverse/new', 200, null, 'GET:static', 'GET:static'],
  ['HEAD', '/api/reverse/new', 200, null, 'HEAD:static', ''],
  ['POST', '/api/reverse/new', 200, null, 'POST:static', 'POST:static'],
  ['GET', '/api/reverse/item', 200, null, 'item', 'item'],
  ['HEAD', '/api/reverse/item', 200, null, 'explicit-head', ''],
  ['POST', '/api/reverse/item', 404, null, null, '404 Not Found'],
  ['GET', '/api/tie/fixed/fixed', 200, null, 'first', 'first'],
  ['POST', '/api/tie/fixed/fixed', 405, 'GET, HEAD', null, 'Method Not Allowed'],
  ['GET', '/missing', 404, null, null, '404 Not Found'],
  ['HEAD', '/api/stream', 202, null, 'stream', ''],
  ['GET', '/api/stream', 200, null, null, '1'],
] as const;

// The host binary is opt-in so the Router suite needs no production tooling dependency.
const workerd = process.env.OE_API_TEST_WORKERD;
const hosts: Array<'dev' | 'start' | 'workerd'> = ['dev', 'start'];
if (workerd) hosts.push('workerd');

test.each(hosts)(
  '%s resolves API paths before HTTP methods',
  async (host) => {
    if (host !== 'dev') {
      const build = launch(process.execPath, [cli, 'build']);
      const code = await build.closed;
      expect(code, build.output()).toBe(0);
    }

    const port = await httpPort();
    const origin = `http://127.0.0.1:${port}`;
    const server =
      host === 'workerd'
        ? await launchWorkerd(workerd!, port)
        : launch(
            process.execPath,
            host === 'dev'
              ? [cli, 'dev', '--host', '127.0.0.1', '--port', String(port), '--strictPort']
              : [cli, 'start'],
            {
              ...process.env,
              OPEN_ELEMENT_HOST: '127.0.0.1',
              OPEN_ELEMENT_PORT: String(port),
            },
          );
    try {
      const ready = expect
        .poll(
          () =>
            fetch(origin + '/api/control/new', { signal: AbortSignal.timeout(1000) }).then((res) =>
              res.text(),
            ),
          {
            timeout: 15_000,
          },
        )
        .toBe('static');
      await Promise.race([
        ready,
        server.closed.then(() => {
          throw new Error(server.output());
        }),
      ]);
      for (const [method, path, status, allow, route, body] of cases) {
        const response = await fetch(origin + path, {
          method,
          headers: { origin },
          signal: AbortSignal.timeout(5000),
        });
        expect
          .soft(
            [
              response.status,
              response.headers.get('allow'),
              response.headers.get('x-route'),
              await response.text(),
            ],
            method + ' ' + path,
          )
          .toEqual([status, allow, route, body]);
        if (route)
          expect.soft(response.headers.get('x-fixture'), method + ' ' + path).toBe('middleware');
      }
      if (host === 'workerd') {
        const context = await fetch(origin + '/api/context', { signal: AbortSignal.timeout(5000) });
        expect(await context.json()).toEqual(['worker-binding', 'function']);
      }
    } finally {
      await server.stop();
    }
  },
  40_000,
);

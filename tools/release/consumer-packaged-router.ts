/**
 * Strict, isolated packed Router consumers.
 *
 * Two contracts are proven against the final tarballs, never workspace source:
 *
 *  1. Route Mode (`@openelement/router/router`, `/http`, `/router/client`)
 *     installs and typechecks with Element and Hono absent, `strict`, and
 *     `skipLibCheck: false` on the supported TypeScript floor (5.9.3).
 *  2. Framework Mode (the package root) installs Element alongside Router,
 *     typechecks the documented root with the same strict settings, and
 *     matches Router's declared dependency/peer metadata.
 *
 * The declaration graph must resolve without undeclared globals: the
 * URLPattern types are Router-owned per `route-table.ts`, not a DOM-lib
 * version assumption.
 */
import { tmpdir } from 'node:os';
import { assertPackedTarballsFresh, runProcess } from './consumer-packaged-shared.ts';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PACKAGE_VERSION } from '../repo/project-constants.ts';
import { readPackages } from '../lib/package-graph.ts';
import { tarballPath } from '../lib/npm-tarball.ts';

const repoRoot = resolve(import.meta.dirname!, '../..');
const packages = await readPackages();
const router = packages.find((pkg) => pkg.name === '@openelement/router');
const element = packages.find((pkg) => pkg.name === '@openelement/element');
const protocol = packages.find((pkg) => pkg.name === '@openelement/protocol');
const compiler = packages.find((pkg) => pkg.name === '@openelement/compiler');
if (!router) throw new Error('@openelement/router is missing from the package graph');
if (!element) throw new Error('@openelement/element is missing from the package graph');
if (!protocol) throw new Error('@openelement/protocol is missing from the package graph');
if (!compiler) throw new Error('@openelement/compiler is missing from the package graph');
const routerTarball = join(repoRoot, tarballPath(router));
const elementTarball = join(repoRoot, tarballPath(element));
const protocolTarball = join(repoRoot, tarballPath(protocol));
const compilerTarball = join(repoRoot, tarballPath(compiler));
for (const tarball of [routerTarball, elementTarball, protocolTarball, compilerTarball]) {
  if (!existsSync(tarball))
    throw new Error(`Missing ${tarball}; run pnpm --dir tools/release run pack:dry-run first`);
}
await assertPackedTarballsFresh([routerTarball, elementTarball, protocolTarball, compilerTarball]);

async function run(command: string, args: string[], cwd: string): Promise<string> {
  const result = await runProcess(command, args, cwd);
  if (!result.success) throw new Error(`${command} ${args.join(' ')} failed:\n${result.output}`);
  return result.output;
}

const STRICT_TSCONFIG = {
  compilerOptions: {
    target: 'ES2022',
    module: 'NodeNext',
    moduleResolution: 'NodeNext',
    strict: true,
    noEmit: true,
    skipLibCheck: false,
  },
};

async function routeModeConsumer(tmp: string, hono?: string): Promise<void> {
  await writeFile(
    join(tmp, 'package.json'),
    JSON.stringify(
      {
        name: 'openelement-router-route-mode-consumer',
        private: true,
        type: 'module',
        dependencies: {
          '@openelement/router': `file:${routerTarball}`,
          ...(hono && { hono }),
        },
        devDependencies: { typescript: '5.9.3' },
        // The packed router's REGULAR transitive workspace pins (#1557:
        // protocol, compiler) have no published copy before release day, and
        // Route Mode must keep Element absent (it ships as a peer in the
        // packed manifest) — overrides redirect only those two, installing
        // nothing by themselves.
        overrides: {
          '@openelement/protocol': `file:${protocolTarball}`,
          '@openelement/compiler': `file:${compilerTarball}`,
        },
      },
      null,
      2,
    ),
  );
  await run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund'], tmp);
  const manifest = JSON.parse(
    await readFile(join(tmp, 'node_modules/@openelement/router/package.json'), 'utf8'),
  );
  if (
    manifest.peerDependencies?.hono !== router?.importValues.hono ||
    !manifest.peerDependenciesMeta?.hono?.optional
  ) {
    throw new Error('Packed optional Hono peer differs from Router source');
  }
  if (hono) {
    await writeFile(
      join(tmp, 'adapter.ts'),
      `import { createHonoAdapter } from '@openelement/router/hono';
import { createRouteMiddleware } from '@openelement/router/http';
let cancelled = 0;
const route = createRouteMiddleware([{ path: '/base/item', handlers: {
  POST: request => request.formData().then(data => new Response(String(data.get('name')))),
 } }], {
  methodNotAllowed: (_, allow) => new Response(new ReadableStream({ cancel() { cancelled++; } }),
    { status: 405, headers: { Allow: allow.join(', ') } }),
});
const direct = await route(new Request('https://example.org/base/item', { method: 'HEAD' }),
  () => Promise.reject(new Error('miss')));
if (direct.status !== 405 || direct.body || cancelled !== 1) throw new Error('direct HEAD cleanup');
cancelled = 0;
const app = await createHonoAdapter((request, env) =>
  route(request, () => Promise.resolve(new Response(String(env?.host)))));
const send = (path: string, init?: RequestInit) =>
  app.fetch(new Request('https://example.org/base/' + path, init), { host: 'bound' });
if (await (await send('other')).text() !== 'bound') throw new Error('missing binding');
const head = await send('item', { method: 'HEAD' });
if (cancelled !== 1 || head.status !== 405 || head.headers.get('allow') !== 'POST' || head.body) throw new Error('HEAD mismatch');
const post = await send('item', { method: 'POST', body: new URLSearchParams({ name: 'ok' }) });
if (await post.text() !== 'ok') throw new Error('POST mismatch');
`,
    );
    await writeFile(join(tmp, 'tsconfig.json'), JSON.stringify(STRICT_TSCONFIG));
    await run('node', ['node_modules/typescript/bin/tsc'], tmp);
    await run('node', ['adapter.ts'], tmp);
    return;
  }
  await writeFile(
    join(tmp, 'tsconfig.json'),
    JSON.stringify({ ...STRICT_TSCONFIG, include: ['route-mode.ts'] }, null, 2),
  );
  await writeFile(
    join(tmp, 'route-mode.ts'),
    `import { URLPatternRouter, type RouteRecord } from '@openelement/router/router';
import { createRouteMiddleware } from '@openelement/router/http';
import { createRouter, type RouterInstance } from '@openelement/router/router/client';
const records: RouteRecord[] = [{ path: '/items/:id', methods: ['GET'] }];
const table = new URLPatternRouter(records);
const resolved = table.resolve(new URL('https://example.test/items/42'), '', 'GET');
if (resolved.kind === 'match') {
  const groups: Record<string, string | undefined> = resolved.patternResult.pathname.groups;
  void groups; void resolved.params;
}
void createRouteMiddleware([{ path: '/items/:id', handlers: { GET: () => new Response('ok') } }]);
const typedOnly: RouterInstance | undefined = undefined;
void createRouter; void typedOnly;
`,
  );
  await writeFile(
    join(tmp, 'route-mode.mjs'),
    `import { URLPatternRouter } from '@openelement/router/router';
import { createRouteMiddleware } from '@openelement/router/http';
const table = new URLPatternRouter([{ id: 'item', path: '/items/:id', methods: ['GET'] }]);
const match = table.resolve(new URL('https://example.test/items/42?view=full'), '', 'GET');
if (match.kind !== 'match' || match.params.id !== '42' || match.searchParams.get('view') !== 'full') throw new Error('route resolution failed');
const method = table.resolve(new URL('https://example.test/items/42'), '', 'POST');
if (method.kind !== 'method-not-allowed' || method.allow.join(',') !== 'GET,HEAD') throw new Error('method semantics failed');
const routeMiddleware = createRouteMiddleware([{ path: '/items/:id', handlers: { GET: (request, context) => Response.json({ id: context.params.id, aborted: request.signal.aborted }) } }]);
const hostNext = () => Promise.resolve(new Response('host fallthrough', { status: 404 }));
const ok = await routeMiddleware(new Request('https://example.test/items/7'), hostNext);
if (ok.status !== 200 || (await ok.json()).id !== '7') throw new Error('HTTP route failed');
const wrong = await routeMiddleware(new Request('https://example.test/items/7', { method: 'POST' }), hostNext);
if (wrong.status !== 405 || wrong.headers.get('allow') !== 'GET, HEAD') throw new Error('HTTP 405 failed');
const controller = new AbortController();
const aborted = new Request('https://example.test/items/7', { signal: controller.signal });
controller.abort();
if (!(await (await routeMiddleware(aborted, hostNext)).json()).aborted) throw new Error('cancellation cleanup failed');
const { createHonoAdapter } = await import('@openelement/router/hono');
try {
  await createHonoAdapter(hostNext);
  throw new Error('adapter loaded without its peer');
} catch (error) {
  if (error.code !== 'OE_ADAPTER_HONO_MISSING') throw error;
}
console.log('packed Router Route Mode PASS');
`,
  );
  for (const absent of [
    'node_modules/@openelement/element',
    'node_modules/hono',
    'node_modules/@hono/vite-dev-server',
    'node_modules/preact',
    'node_modules/lit',
    'node_modules/@lit-labs/ssr',
  ]) {
    if (existsSync(join(tmp, absent))) {
      throw new Error(`Route Mode installed optional runtime: ${absent}`);
    }
  }
  await run('node', ['node_modules/typescript/bin/tsc'], tmp);
  const output = await run('node', ['route-mode.mjs'], tmp);
  if (!output.includes('packed Router Route Mode PASS')) {
    throw new Error('Router probe did not run');
  }
}

async function frameworkRootConsumer(tmp: string): Promise<void> {
  await writeFile(
    join(tmp, 'package.json'),
    JSON.stringify(
      {
        name: 'openelement-router-root-consumer',
        private: true,
        type: 'module',
        dependencies: {
          '@openelement/router': `file:${routerTarball}`,
          '@openelement/element': `file:${elementTarball}`,
          // #1557 transitive workspace pins, satisfied from local tarballs.
          '@openelement/protocol': `file:${protocolTarball}`,
          '@openelement/compiler': `file:${compilerTarball}`,
        },
        devDependencies: { typescript: '5.9.3' },
      },
      null,
      2,
    ),
  );
  await writeFile(
    join(tmp, 'tsconfig.json'),
    JSON.stringify({ ...STRICT_TSCONFIG, include: ['root.ts', 'delivery-check.d.ts'] }, null, 2),
  );
  // The documented root: Framework Mode authoring. Element must resolve for
  // these declarations; the consumer installs it exactly as the README says.
  await writeFile(
    join(tmp, 'root.ts'),
    `import { createRequestContext, definePage } from '@openelement/router';
import type {
  FunctionPageComponent,
  LoaderContext,
  OpenElementFunctionPageDescriptor,
} from '@openelement/router';
const authoring: typeof definePage = definePage;
const descriptor: OpenElementFunctionPageDescriptor | undefined = undefined;
const pageComponent: FunctionPageComponent | undefined = undefined;
void authoring; void descriptor; void pageComponent;
async function loader(context: LoaderContext<Record<string, unknown>>) {
  return { url: context.request.url };
}
void loader;
const context = createRequestContext({
  request: new Request('https://example.test/items/42?view=full'),
  params: { id: '42' },
});
if (context.path !== '/items/42') throw new Error('request context failed');
`,
  );
  await run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund'], tmp);
  if (!existsSync(join(tmp, 'node_modules/@openelement/element'))) {
    throw new Error('Framework Mode root did not install the declared Element peer');
  }
  // The declaration bundler keeps this tuple private. Check a copy in the same
  // lexical scope without exposing it or changing the installed package. Its
  // imports are package specifiers resolved by the consumer's TypeScript.
  const delivery = await readFile(
    join(tmp, 'node_modules/@openelement/router/src/internal/island-media.d.ts'),
    'utf8',
  );
  await writeFile(
    join(tmp, 'delivery-check.d.ts'),
    `${delivery}
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
  (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;
type DeliveryStrategies = Assert<Equal<
  typeof ISLAND_DELIVERY_STRATEGIES,
  readonly ['load', 'idle', 'visible', 'only', 'none', 'media']
>>;
`,
  );
  await run('node', ['node_modules/typescript/bin/tsc'], tmp);
  await writeFile(
    join(tmp, 'root.mjs'),
    `import { createRequestContext } from '@openelement/router';
const context = createRequestContext({ request: new Request('https://example.test/items/42?view=full') });
if (context.path !== '/items/42' || context.searchParams.get('view') !== 'full') throw new Error('request context failed');
console.log('packed Router Framework Mode root PASS');
`,
  );
  const output = await run('node', ['root.mjs'], tmp);
  if (!output.includes('packed Router Framework Mode root PASS')) {
    throw new Error('Framework Mode root probe did not run');
  }
}

const routeModeTmp = await mkdtemp(join(tmpdir(), 'openelement-packed-router-routemode-'));
const rootTmp = await mkdtemp(join(tmpdir(), 'openelement-packed-router-root-'));
try {
  await routeModeConsumer(routeModeTmp);
  console.log(`Packed Router Route Mode passed for ${PACKAGE_VERSION} without Element.`);
  for (const version of ['4.13.16', '5.0.0']) {
    const tmp = await mkdtemp(join(tmpdir(), 'openelement-packed-hono-'));
    try {
      await routeModeConsumer(tmp, version);
      console.log(`Packed Router adapter passed with Hono ${version}.`);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  await frameworkRootConsumer(rootTmp);
  console.log(`Packed Router Framework Mode root passed for ${PACKAGE_VERSION} with Element.`);
} finally {
  await rm(routeModeTmp, { recursive: true }).catch(() => undefined);
  await rm(rootTmp, { recursive: true }).catch(() => undefined);
}

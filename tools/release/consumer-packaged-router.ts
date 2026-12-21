/**
 * Strict, isolated packed Router consumers.
 *
 * Two contracts are proven against the final tarballs, never workspace source:
 *
 *  1. Route Mode, document rendering and the Nitro mount
 *     installs and typechecks with Compiler, Element and Hono absent, `strict`, and
 *     `skipLibCheck: false` on the supported TypeScript floor (5.9.3).
 *  2. Framework Mode (the package root) installs Element alongside Router,
 *     typechecks the documented root with the same strict settings, and
 *     matches Router's declared dependency/peer metadata.
 *
 * The declaration graph must resolve without undeclared globals: the
 * URLPattern types are Router-owned per `route-table.ts`, not a DOM-lib
 * version assumption.
 */
import { packedMixedConsumer } from './consumer-packaged-mixed.ts';
import { packedLitConsumer } from './consumer-packaged-lit.ts';
import {
  assertRouterPeersAbsent,
  repoRoot,
  runConsumerOrThrow,
} from './consumer-packaged-process.ts';
import {
  installPacked,
  type PackedAppTarball,
  packedFileSpecs,
  resolvePackedAppTarballs,
} from './consumer-packaged-tarballs.ts';
import { tmpdir } from 'node:os';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { PACKAGE_VERSION } from '../lib/release-roster.ts';

const tarballs = await resolvePackedAppTarballs([
  '@openelement/router',
  '@openelement/element',
  '@openelement/protocol',
  '@openelement/compiler',
]);
const [router, element, protocol, compiler] = tarballs;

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

async function strictConsumer(tmp: string, framework: boolean, hono?: string) {
  await mkdir(tmp);
  // Route Mode receives Protocol transitively, without either Native peer.
  await writeFile(
    join(tmp, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: { ...packedFileSpecs(framework ? tarballs : [router]), ...(hono && { hono }) },
      devDependencies: { typescript: '5.9.3' },
      overrides: packedFileSpecs([protocol]),
    }),
  );
  await installPacked(tmp, framework ? tarballs : [router, protocol]);
}

async function routeModeConsumer(tmp: string, hono?: string): Promise<void> {
  await strictConsumer(tmp, false, hono);
  const manifest = JSON.parse(
    await readFile(join(tmp, 'node_modules/@openelement/router/package.json'), 'utf8'),
  );
  if (
    manifest.peerDependencies?.hono !== '>=5.0.0' ||
    manifest.peerDependencies.hono !== router.importValues.hono ||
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
const stream = () => new ReadableStream({ cancel() { cancelled++; } });
const route = createRouteMiddleware([{ path: '/base/item', handlers: {
  POST: request => request.formData().then(data => new Response(String(data.get('name')))),
 } }], {
  methodNotAllowed: (_, allow) => new Response(stream(),
    { status: 405, headers: { Allow: allow.join(', ') } }),
});
const direct = await route(new Request('https://example.org/base/item', { method: 'HEAD' }),
  () => Promise.reject(new Error('miss')));
if (direct.status !== 405 || direct.body || cancelled !== 1) throw new Error('direct HEAD cleanup');
cancelled = 0;
const app = await createHonoAdapter((request, env) =>
  route(request, async () => new Response(request.method === 'HEAD' ? stream() : String(env?.host))));
const send = (path: string, init?: RequestInit) =>
  app.fetch(new Request('https://example.org/base/' + path, init), { host: 'bound' });
if (await (await send('other')).text() !== 'bound') throw new Error('missing binding');
const head = await send('item', { method: 'HEAD' });
if (cancelled !== 1 || head.status !== 405 || head.headers.get('allow') !== 'POST' || head.body) throw new Error('HEAD mismatch');
cancelled = 0;
const fallback = await send('other', { method: 'HEAD' });
if (cancelled !== 1 || fallback.status !== 200 || fallback.body) throw new Error('raw HEAD cleanup');
const post = await send('item', { method: 'POST', body: new URLSearchParams({ name: 'ok' }) });
if (await post.text() !== 'ok') throw new Error('POST mismatch');
`,
    );
    await writeFile(join(tmp, 'tsconfig.json'), JSON.stringify(STRICT_TSCONFIG));
    await runConsumerOrThrow('node', ['node_modules/typescript/bin/tsc'], tmp);
    await runConsumerOrThrow('node', ['adapter.ts'], tmp);
    return;
  }
  await writeFile(join(tmp, 'tsconfig.json'), JSON.stringify(STRICT_TSCONFIG));
  await writeFile(
    join(tmp, 'route-mode.ts'),
    `import { createRequestContext, defineConfig, definePage, type LoaderContext } from '@openelement/router';
const context = createRequestContext({request: new Request('https://example.test/items/42?view=full')});
if (context.searchParams.get('view') !== 'full') throw new Error('request context failed');
const config = defineConfig({});
const loader = (ctx: LoaderContext) => ctx.request.url;
void config; void definePage; void loader;
import { createPageHandler } from '@openelement/router/document';
import { createOpenElementNitroHandler } from '@openelement/router/nitro-mount';
const serve = createOpenElementNitroHandler<{ price: number }>({
  handler: (req, context) => {
    const price: number | undefined = context?.env?.price;
    // @ts-expect-error The host binding retains its declared type.
    const text: string | undefined = context?.env?.price;
    return Response.json({ url: req.url, price });
  },
});
void serve; void createPageHandler;
import { URLPatternRouter, type RouteRecord } from '@openelement/router/router';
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
    `import './route-mode.ts';
import { defineIslandConfig } from '@openelement/router';
defineIslandConfig({root:'shadow'});
import { URLPatternRouter } from '@openelement/router/router';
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
  assertRouterPeersAbsent(tmp, [
    '@openelement/element',
    '@openelement/compiler',
    'hono',
    '@hono/vite-dev-server',
    'preact',
    'lit',
    '@lit-labs/ssr',
  ]);
  await runConsumerOrThrow('node', ['node_modules/typescript/bin/tsc'], tmp);
  const output = await runConsumerOrThrow('node', ['route-mode.mjs'], tmp);
  if (!output.includes('packed Router Route Mode PASS')) {
    throw new Error('Router probe did not run');
  }
}

async function frameworkRootConsumer(tmp: string): Promise<void> {
  await strictConsumer(tmp, true);
  await writeFile(join(tmp, 'tsconfig.json'), JSON.stringify(STRICT_TSCONFIG));
  // Native applications install both peers alongside Router.
  await writeFile(
    join(tmp, 'root.ts'),
    `import { createRequestContext, defineIslandConfig, definePage, type IslandDeliveryStrategy } from '@openelement/router';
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
if (context.path !== '/items/42' || context.searchParams.get('view') !== 'full') throw new Error('request context failed');
const delivery = {
  load: undefined, idle: undefined, visible: undefined, only: undefined, none: undefined,
  media: '(min-width: 48rem)',
} satisfies Record<IslandDeliveryStrategy, string | undefined>;
for (const hydrate of Object.keys(delivery) as IslandDeliveryStrategy[]) {
  const media = delivery[hydrate];
  const result = defineIslandConfig({ hydrate, media });
  if (result.hydrate !== hydrate || result.media !== media) throw new Error('delivery mismatch: ' + hydrate);
}
`,
  );
  if (!existsSync(join(tmp, 'node_modules/@openelement/element'))) {
    throw new Error('Framework Mode root did not install the declared Element peer');
  }
  await runConsumerOrThrow('node', ['node_modules/typescript/bin/tsc'], tmp);
  await runConsumerOrThrow('node', ['root.ts'], tmp);
}

// Each consumer has its own dependency tree. Never install in the common parent.
const root = await mkdtemp(join(tmpdir(), 'oe-packed-router-'));
async function example(name: string) {
  const dir = join(root, name);
  await cp(join(repoRoot, 'examples', name), dir, {
    recursive: true,
    filter: (path) =>
      !['node_modules', 'dist', 'dist-public', '.output', '.nitro'].includes(basename(path)),
  });
  return dir;
}

async function installExample(dir: string, ...packages: PackedAppTarball[]) {
  await installPacked(dir, packages, {
    args: ['--prefer-offline', ...packages.map(({ path }) => path)],
  });
}

try {
  await routeModeConsumer(join(root, 'route'));
  console.log(
    `Packed Router Route Mode passed for ${PACKAGE_VERSION} without Element or Compiler.`,
  );
  for (const [i, version] of ['5.0.0', router.importValues.hono].entries()) {
    const tmp = join(root, 'hono-' + i);
    await routeModeConsumer(tmp, version);
    const installed = JSON.parse(
      await readFile(join(tmp, 'node_modules/hono/package.json'), 'utf8'),
    );
    console.log(
      `Packed Router adapter passed with Hono ${installed.version} (requested ${version}).`,
    );
  }
  const lit = await example('lit-quote');
  await installExample(lit, protocol, router);
  const deployed = join(root, 'nitro');
  await mkdir(deployed);
  await packedLitConsumer(lit, deployed);

  const mixed = await example('mixed-quote');
  const author = join(mixed, 'author');
  const app = join(mixed, 'app');
  await installExample(author, protocol, compiler);
  await runConsumerOrThrow('node', ['build.js'], author);
  await installExample(app, protocol, element, router);
  await packedMixedConsumer(app);

  await frameworkRootConsumer(join(root, 'framework'));
  console.log(`Packed Router Framework Mode root passed for ${PACKAGE_VERSION} with Element.`);
} finally {
  await rm(root, { recursive: true, force: true });
}

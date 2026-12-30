/** Vite entry points exercised through the hooks that consume their options. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { openElement } from '../src/vite/index.ts';
import { createOpenPlugin } from '../src/vite/plugin.ts';
import { RESOLVED_ENTRY_ID } from '../src/vite/plugin-virtual-modules.ts';

async function project(plugins: ReturnType<typeof openElement>) {
  const root = mkdtempSync(join(tmpdir(), 'open-element-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const core = plugins.find((plugin) => plugin.name === 'open:core')!;
  const entry = plugins.find((plugin) => plugin.name === 'open:virtual-entry')!;
  const configure = core.configResolved as (config: { root: string; command: 'serve' }) => void;
  const config = core.config as (
    config: { root: string },
    env: { command: string; mode: string },
  ) => Promise<unknown>;
  await config({ root }, { command: 'serve', mode: 'development' });
  configure({ root, command: 'serve' });
  return {
    root,
    scan: core.buildStart as () => Promise<void>,
    load: () => (entry.load as (id: string) => string)(RESOLVED_ENTRY_ID),
  };
}

test('openElement includes the dev server and generates an SSR entry before and after an empty scan', async () => {
  const plugins = openElement();
  expect(plugins.map((plugin) => plugin.name)).toContain('open:dev-server');
  const { scan, load } = await project(plugins);
  const placeholder = load();
  expect(placeholder).toContain('createGeneratedApp');
  expect(placeholder).not.toContain("from 'hono'");
  expect(placeholder).toContain("import 'virtual:open-ssr-polyfill';");
  await scan();
  expect(load()).toContain('createGeneratedApp');
});

test('openElement forwards custom route and island directories to the SSR entry', async () => {
  const { root, scan, load } = await project(
    openElement({
      routesDir: 'pages',
      islandsDir: 'widgets',
      island: { upgradeStrategy: 'load' },
    }),
  );
  mkdirSync(join(root, 'pages'));
  mkdirSync(join(root, 'widgets'));
  writeFileSync(
    join(root, 'pages/index.tsx'),
    'export default function Page() { return <h1>Hello</h1>; }',
  );
  writeFileSync(
    join(root, 'widgets/open-counter.ts'),
    'export const openElement = {};\nexport const tagName = "open-counter";',
  );
  await scan();
  const code = load();
  expect(code).toContain('/pages/index.tsx');
  expect(code).toContain('/widgets/open-counter.ts');
});

test('the SSR entry escapes stylesheet and script URLs from structured injection', async () => {
  const { root, scan, load } = await project(
    openElement({
      head: {
        stylesheets: ['/app.css?v=1&x<"test">'],
        scripts: [{ src: '/app.js?v=1&x<"test">', defer: true }],
      },
    }),
  );
  mkdirSync(join(root, 'app/routes'), { recursive: true });
  writeFileSync(
    join(root, 'app/routes/index.tsx'),
    'export default function Page() { return <h1>Hello</h1>; }',
  );
  await scan();
  const code = load();
  expect(code).toContain('/app.css?v=1&amp;x&lt;&quot;test&quot;&gt;');
  expect(code).toContain('/app.js?v=1&amp;x&lt;&quot;test&quot;&gt;');
});

test('buildStart preserves the missing package cause under the route scan error', async () => {
  const { scan } = await project(createOpenPlugin({ packageIslands: ['@nonexistent/package'] }));
  const failure = scan();
  await expect(failure).rejects.toHaveProperty('code', 'ROUTE_SCAN_ERROR');
  await expect(failure).rejects.toHaveProperty('cause.code', 'OE_PACKAGE_ISLAND_PACKAGE_MISSING');
  await expect(failure).rejects.toThrow('@nonexistent/package');
});

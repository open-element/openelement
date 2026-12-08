/**
 * FLAKE-01 contract — the dev server re-proves cached SSR evaluation failures
 * at the next request instead of replaying them forever.
 *
 * Vite's SSR compatibility runner caches a failed evaluation on the module
 * graph (`ssrError`, rethrown by `ssrLoadModule` before any re-evaluation) and
 * only an explicit invalidation clears it. The dev watcher's recipe re-derive
 * is asynchronous, so a request that lands inside its window can cache the
 * intermediate child-side failure AFTER the rescan already invalidated the
 * modules — from then on every request would serve that stale 500, which is the
 * observed CI signature (`[500, false]` for the whole poll window) this audit
 * row (FLAKE-01) pins.
 *
 * `internal/dev-ssr-error-recovery.ts` owns the recovery: at request start, a
 * cached error means "the runner may rethrow it for a request that never ran",
 * so the errored nodes are invalidated with Vite's own `invalidateModule` and
 * the page is re-proven against the CURRENT facts. This suite pins the unit
 * contract (which nodes are cleared, env isolation, no-op paths) and one real
 * dev-server round-trip (a poisoned entry recovers to a rendered page).
 */

import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { EnvironmentModuleNode, ViteDevServer } from 'vite';
import {
  createDevSsrErrorRecovery,
  installDevSsrErrorRecovery,
} from '../src/vite/internal/dev-ssr-error-recovery.ts';
import { openElement } from '../src/vite/app-vite.ts';
import { RESOLVED_ENTRY_ID } from '../src/vite/plugin-virtual-modules.ts';

interface FakeNode {
  id: string;
  ssrError: Error | null;
  transformResult: { code: string } | null;
}

interface FakeGraph {
  readonly idToModuleMap: Map<string, FakeNode>;
  readonly invalidated: string[];
  getModuleById(id: string): FakeNode | undefined;
  invalidateModule(node: FakeNode): void;
}

function fakeGraph(nodes: FakeNode[]): FakeGraph {
  const invalidated: string[] = [];
  const idToModuleMap = new Map(nodes.map((node) => [node.id, node]));
  return {
    idToModuleMap,
    invalidated,
    getModuleById: (id) => idToModuleMap.get(id),
    invalidateModule: (node) => {
      invalidated.push(node.id);
      node.ssrError = null;
      node.transformResult = null;
    },
  };
}

const nodeOf = (id: string, ssrError: Error | null = null): FakeNode => ({
  id,
  ssrError,
  transformResult: { code: `// ${id}` },
});

function fakeServer(graphs: Record<string, FakeGraph>): ViteDevServer {
  return {
    environments: Object.fromEntries(
      Object.entries(graphs).map(([name, moduleGraph]) => [name, { name, moduleGraph }]),
    ),
  } as unknown as ViteDevServer;
}

describe('the recovery clears exactly the cached evaluation errors', () => {
  test('a clean graph is untouched (common request path)', () => {
    const entry = nodeOf('\0entry');
    const graph = fakeGraph([entry, nodeOf('/app/page.tsx')]);
    const recovery = createDevSsrErrorRecovery(fakeServer({ ssr: graph }));
    expect(recovery.recover()).toBe(false);
    expect(graph.invalidated).toEqual([]);
    expect(entry.transformResult).not.toBeNull();
  });

  test('every errored node is invalidated, clean siblings are not', () => {
    const entry = nodeOf('\0entry', new Error('stale child failure'));
    const page = nodeOf('/app/page.tsx', new Error('stale page failure'));
    const clean = nodeOf('/app/islands/panel.tsx');
    const graph = fakeGraph([entry, page, clean]);
    const recovery = createDevSsrErrorRecovery(fakeServer({ ssr: graph }));
    expect(recovery.recover()).toBe(true);
    expect(graph.invalidated.sort()).toEqual(['\0entry', '/app/page.tsx']);
    expect(entry.ssrError).toBeNull();
    expect(page.ssrError).toBeNull();
    expect(entry.transformResult).toBeNull();
    expect(clean.transformResult).not.toBeNull();
    // The recovery is one-shot per poisoned state: a clean graph is a no-op.
    expect(recovery.recover()).toBe(false);
    expect(graph.invalidated).toHaveLength(2);
  });

  test('environments are independent', () => {
    const ssrEntry = nodeOf('\0entry', new Error('stale'));
    const ssr = fakeGraph([ssrEntry]);
    const clientEntry = nodeOf('\0entry');
    const client = fakeGraph([clientEntry]);
    const recovery = createDevSsrErrorRecovery(fakeServer({ ssr, client }));
    expect(recovery.recover()).toBe(true);
    expect(ssr.invalidated).toEqual(['\0entry']);
    expect(client.invalidated).toEqual([]);
    expect(clientEntry.transformResult).not.toBeNull();
  });

  test('a poisoned non-entry module is recovered too (no entry-id allowlist)', () => {
    const page = nodeOf('/app/page.tsx', new Error('stale'));
    const graph = fakeGraph([page]);
    const recovery = createDevSsrErrorRecovery(fakeServer({ ssr: graph }));
    expect(recovery.recover()).toBe(true);
    expect(graph.invalidated).toEqual(['/app/page.tsx']);
  });
});

const FIXTURE_DIR = join(import.meta.dirname!, '../__test_fixtures__/dev-ssr-error-recovery');

const PAGE_TSX = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'home-page', root: 'shadow' });

export default function HomePage() {
  return (
    <main class="home">
      <probe-card label="from-child"></probe-card>
    </main>
  );
}
`;

const ISLAND_TSX = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'probe-card',
  root: 'light',
  hydrate: 'load',
  ssr: true,
  properties: { label: { default: '' } },
});

export default function ProbeCard(props: { label: string }) {
  return <article class="probe-card">{props.label}</article>;
}
`;

const ROUTE_TSX = `import { definePage } from '@openelement/router';
import HomePage from '../components/page-home.tsx';

export default definePage(HomePage, { renderIntent: { mode: 'dynamic' } });
`;

function writeFixture(): void {
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
  for (const dir of ['app/routes', 'app/components', 'app/islands', 'node_modules/@openelement']) {
    mkdirSync(join(FIXTURE_DIR, dir), { recursive: true });
  }
  writeFileSync(join(FIXTURE_DIR, 'index.html'), '<html><body></body></html>', 'utf8');
  writeFileSync(
    join(FIXTURE_DIR, 'package.json'),
    JSON.stringify({ name: 'dev-ssr-error-recovery-fixture', private: true, type: 'module' }),
    'utf8',
  );
  writeFileSync(join(FIXTURE_DIR, 'app/components/page-home.tsx'), PAGE_TSX, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/islands/probe-card.tsx'), ISLAND_TSX, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/index.tsx'), ROUTE_TSX, 'utf8');
  symlinkSync('../../../..', join(FIXTURE_DIR, 'node_modules/@openelement/router'), 'dir');
  symlinkSync(
    '../../../../../element',
    join(FIXTURE_DIR, 'node_modules/@openelement/element'),
    'dir',
  );
}

let server: ViteDevServer;
let base: string;
let previousCwd: string;

beforeAll(async () => {
  writeFixture();
  previousCwd = process.cwd();
  process.chdir(FIXTURE_DIR);
  const { createServer } = await import('vite');
  const ambientNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  try {
    server = await createServer({
      root: FIXTURE_DIR,
      logLevel: 'silent',
      configFile: false,
      oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
      server: { host: '127.0.0.1', port: 0 },
      plugins: openElement({ routesDir: 'app/routes', islandsDir: 'app/islands', layout: false }),
    });
  } finally {
    if (ambientNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = ambientNodeEnv;
  }
  await server.listen(0, '127.0.0.1');
  const localUrl = server.resolvedUrls?.local?.[0];
  if (localUrl === undefined) throw new Error('dev server did not publish a local URL');
  base = localUrl.replace(/\/$/, '');
}, 180_000);

afterAll(async () => {
  await server?.close();
  process.chdir(previousCwd);
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
});

async function fetchPage(): Promise<{ status: number; body: string }> {
  const response = await fetch(`${base}/`);
  return { status: response.status, body: await response.text() };
}

test(
  'a poisoned SSR entry recovers at the next request (real dev server)',
  { timeout: 120_000 },
  async () => {
    const initial = await fetchPage();
    expect(initial.status).toBe(200);
    expect(initial.body).toContain('probe-card');

    const ssrGraph = server.environments.ssr!.moduleGraph;
    const entry = ssrGraph.getModuleById(RESOLVED_ENTRY_ID) as
      | (EnvironmentModuleNode & { ssrError: Error | null })
      | undefined;
    expect(entry, 'the SSR entry module is in the graph after the first request').toBeDefined();
    // Exactly the state the in-flight race leaves behind: a cached failure on
    // the entry (Vite rethrows it before re-evaluating the module).
    entry!.ssrError = new Error('test: stale cached SSR evaluation failure');

    // The middleware installed by open:core drops cached errors and re-proves
    // the page against the current module graph.
    const recovered = await fetchPage();
    expect(recovered.status).toBe(200);
    expect(recovered.body).toContain('probe-card');
    expect(entry!.ssrError ?? null).toBeNull();

    // A clean graph stays a plain request (no repeated invalidation).
    const again = await fetchPage();
    expect(again.status).toBe(200);
  },
);

test('the install seam returns the recovery hook it registered', { timeout: 60_000 }, () => {
  // The real dev server above proved the ordering behaviorally (a poisoned
  // entry recovers); this pins the install seam so a refactor cannot silently
  // drop the middleware from `configureServer`.
  const installed = installDevSsrErrorRecovery(server);
  expect(typeof installed.recover).toBe('function');
  // A fresh server with no errors must not report a recovery.
  expect(installed.recover()).toBe(false);
});

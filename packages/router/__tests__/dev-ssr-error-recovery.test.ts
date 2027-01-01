// FLAKE-01: the next request must recover from a failed SSR evaluation,
// including a dependency that failed during a recipe refresh.
import { EventEmitter } from 'node:events';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import type { ViteDevServer } from 'vite';
import {
  installDevSsrErrorRecovery,
  recoverDevSsrErrors,
} from '../src/vite/internal/dev-ssr-error-recovery.ts';
import { openElement } from '../src/vite/app-vite.ts';
import { RESOLVED_ENTRY_ID, VIRTUAL_ENTRY_ID } from '../src/vite/plugin-virtual-modules.ts';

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
  test.each([
    { statusCode: 200, writableFinished: true, recover: false },
    { statusCode: 404, writableFinished: true, recover: false },
    { statusCode: 500, writableFinished: true, recover: true },
    { statusCode: 200, writableFinished: false, recover: true },
  ])(
    'response $statusCode finished=$writableFinished scans only on failure',
    ({ statusCode, writableFinished, recover }) => {
      const child = nodeOf('/lazy.js');
      const ssr = fakeGraph([nodeOf(RESOLVED_ENTRY_ID), child]);
      const client = fakeGraph([nodeOf('/client.js')]);
      const server = fakeServer({ ssr, client });
      const use = vi.fn();
      const next = vi.fn();
      const response = Object.assign(new EventEmitter(), { statusCode, writableFinished });
      installDevSsrErrorRecovery(Object.assign(server, { middlewares: { use } }));
      const scans = [ssr, client].map((graph) => vi.spyOn(graph.idToModuleMap, 'values'));
      use.mock.calls[0]![0]({}, response, next);
      expect(next).toHaveBeenCalledOnce();
      for (const scan of scans) expect(scan).not.toHaveBeenCalled();
      if (recover) child.ssrError = new Error('lazy dependency failed after entry load');
      response.emit('close');
      for (const scan of scans) expect(scan).toHaveBeenCalledTimes(recover ? 1 : 0);
      expect(ssr.invalidated).toEqual(recover ? ['/lazy.js'] : []);
      expect(client.invalidated).toEqual([]);
    },
  );

  test('a clean graph is untouched (common request path)', () => {
    const entry = nodeOf('\0entry');
    const graph = fakeGraph([entry, nodeOf('/app/page.tsx')]);
    const server = fakeServer({ ssr: graph });
    expect(recoverDevSsrErrors(server)).toBe(false);
    expect(graph.invalidated).toEqual([]);
    expect(entry.transformResult).not.toBeNull();
  });

  test('every errored node is invalidated, clean siblings are not', () => {
    const entry = nodeOf('\0entry', new Error('stale child failure'));
    const page = nodeOf('/app/page.tsx', new Error('stale page failure'));
    const clean = nodeOf('/app/components/panel.tsx');
    const graph = fakeGraph([entry, page, clean]);
    const server = fakeServer({ ssr: graph });
    expect(recoverDevSsrErrors(server)).toBe(true);
    expect(graph.invalidated.sort()).toEqual(['\0entry', '/app/page.tsx']);
    expect(entry.ssrError).toBeNull();
    expect(page.ssrError).toBeNull();
    expect(entry.transformResult).toBeNull();
    expect(clean.transformResult).not.toBeNull();
    // The recovery is one-shot per poisoned state: a clean graph is a no-op.
    expect(recoverDevSsrErrors(server)).toBe(false);
    expect(graph.invalidated).toHaveLength(2);
  });

  test('environments are independent', () => {
    const ssrEntry = nodeOf('\0entry', new Error('stale'));
    const ssr = fakeGraph([ssrEntry]);
    const clientEntry = nodeOf('\0entry');
    const client = fakeGraph([clientEntry]);
    const server = fakeServer({ ssr, client });
    expect(recoverDevSsrErrors(server)).toBe(true);
    expect(ssr.invalidated).toEqual(['\0entry']);
    expect(client.invalidated).toEqual([]);
    expect(clientEntry.transformResult).not.toBeNull();
  });

  test('a poisoned non-entry module is recovered too (no entry-id allowlist)', () => {
    const page = nodeOf('/app/page.tsx', new Error('stale'));
    const graph = fakeGraph([page]);
    const server = fakeServer({ ssr: graph });
    expect(recoverDevSsrErrors(server)).toBe(true);
    expect(graph.invalidated).toEqual(['/app/page.tsx']);
  });
});

const FIXTURE_DIR = join(import.meta.dirname!, '../__test_fixtures__/dev-ssr-error-recovery');

const PAGE_TSX = `/** @jsxImportSource @openelement/element */

export const openElement = ({ tag: 'home-page', root: 'shadow' });

export default function HomePage() {
  return (
    <main class="home">
      <probe-card label="from-child"></probe-card>
    </main>
  );
}
`;

const ISLAND_TSX = `/** @jsxImportSource @openelement/element */

export const openElement = ({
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

const ROUTE_TSX = `import '../components/page-home.tsx';

export const render = 'dynamic';

export default function HomeRoute() {
  return <home-page></home-page>;
}
`;

function writeFixture(): void {
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
  for (const dir of [
    'app/routes',
    'app/components',
    'app/components',
    'node_modules/@openelement',
  ]) {
    mkdirSync(join(FIXTURE_DIR, dir), { recursive: true });
  }
  writeFileSync(join(FIXTURE_DIR, 'index.html'), '<html><body></body></html>', 'utf8');
  writeFileSync(
    join(FIXTURE_DIR, 'package.json'),
    JSON.stringify({ name: 'dev-ssr-error-recovery-fixture', private: true, type: 'module' }),
    'utf8',
  );
  writeFileSync(join(FIXTURE_DIR, 'app/components/page-home.tsx'), PAGE_TSX, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/components/probe-card.tsx'), ISLAND_TSX, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/index.tsx'), ROUTE_TSX, 'utf8');
  writeFileSync(
    join(FIXTURE_DIR, 'probe.js'),
    `
    if (process.env.OE_TEST_SSR_PROBE === 'child') throw new Error('transient child error');
  `,
  );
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
      plugins: [
        openElement({ routesDir: 'app/routes', islandsDir: 'app/components', layout: false }),
        {
          name: 'test:ssr-transient-failure',
          transform(code, id) {
            if (id === RESOLVED_ENTRY_ID)
              return `import '/probe.js';
          if (process.env.OE_TEST_SSR_PROBE === 'entry') throw new Error('transient entry error');
          ${code}`;
          },
        },
      ],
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
  const response = await fetch(`${base}/`, { headers: { accept: 'text/html' } });
  return { status: response.status, body: await response.text() };
}

test.each(['entry', 'child'])(
  'a transient %s failure recovers on the next HTTP request without editing files',
  { timeout: 120_000 },
  async (source) => {
    server.environments.ssr!.moduleGraph.invalidateAll();
    const report = vi.spyOn(server.config.logger, 'error');
    vi.stubEnv('OE_TEST_SSR_PROBE', source);
    try {
      const failed = await fetchPage();
      expect(failed.status).toBe(500);
      expect(report).toHaveBeenCalledWith(expect.stringContaining(`transient ${source} error`));
      expect(failed.body).not.toContain(`transient ${source} error`);
      expect(failed.body).toMatch(/<!DOCTYPE html>/i);
      expect(failed.body).toContain('<html lang="en">');
      expect(failed.body).toContain('<meta charset="utf-8">');
      expect(failed.body).toContain(
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
      );
      expect(failed.body).toContain('<title>Internal Server Error</title>');
      expect(failed.body).toContain('<main><h1>500 Internal Server Error</h1>');
      expect(failed.body).toContain('/@vite/client');
      expect(failed.body).not.toMatch(/<script\b(?![^>]*\bsrc=)/i);
    } finally {
      report.mockRestore();
      vi.unstubAllEnvs();
    }
    const recovered = await fetchPage();
    expect(recovered.status).toBe(200);
    expect(recovered.body).toContain('probe-card');
    expect((await fetchPage()).status).toBe(200);
  },
);

test('a separate failed SSR load cannot poison the first HTTP request', async () => {
  server.environments.ssr!.moduleGraph.invalidateAll();
  vi.stubEnv('OE_TEST_SSR_PROBE', 'child');
  try {
    await expect(server.ssrLoadModule(VIRTUAL_ENTRY_ID)).rejects.toThrow('transient child error');
  } finally {
    vi.unstubAllEnvs();
  }
  expect((await fetchPage()).status).toBe(200);
});

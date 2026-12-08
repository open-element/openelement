/**
 * DUP-07 — ONE hand-written module-graph invalidation helper.
 *
 * Before this helper eleven sites called Vite's `graph.invalidateModule(...)` by
 * hand and each restated the "which graph / which id / which file / which Vite
 * parameters" rules: the watcher's id list, its `.mdx` virtual ids, its recipe
 * consumers, the virtual entry ids, the dev component-sheet adapter, the style
 * edge adapters, the HMR shape check and the SSR error recovery. The rule table
 * below pins every rule once, at the helper boundary; {@linkcode readRouterSources}
 * then pins that no production source in the Router package calls Vite's
 * operation directly (the helper is the ONE call site).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test } from 'vitest';
import {
  environmentModuleGraphs,
  invalidateEnvironmentModuleFiles,
  invalidateEnvironmentModules,
  invalidateModuleFile,
  invalidateModuleGraphId,
  invalidateModuleNode,
  type InvalidationGraph,
} from '../src/vite/internal/module-graph-invalidation.ts';

const REPO_ROOT = new URL('../../../', import.meta.url).pathname;

interface FakeNode {
  readonly id: string | null;
  readonly file?: string;
}

interface Recorded {
  readonly node: string | null;
  readonly seen: Set<FakeNode> | undefined;
  readonly timestamp: number | undefined;
  readonly isHmr: boolean | undefined;
  readonly softInvalidate: boolean | undefined;
}

/** A structural graph with the helper's face, recording every invalidation. */
function fakeGraph(nodes: readonly FakeNode[], byFile?: Map<string, Set<FakeNode>>) {
  const calls: Recorded[] = [];
  const graph: InvalidationGraph<FakeNode> = {
    getModuleById: (id) => nodes.find((node) => node.id === id),
    getModulesByFile: (file) => byFile?.get(file),
    idToModuleMap: new Map(nodes.map((node) => [node.id ?? '', node])),
    invalidateModule(node, seen, timestamp, isHmr, softInvalidate) {
      calls.push({ node: node.id, seen, timestamp, isHmr, softInvalidate });
    },
  };
  return { graph, calls };
}

/** A fake dev server with the two environment graphs the dev server really has. */
function fakeServer(client: InvalidationGraph<FakeNode>, ssr: InvalidationGraph<FakeNode>) {
  return {
    environments: {
      client: { moduleGraph: client },
      ssr: { moduleGraph: ssr },
    },
  } as unknown as Parameters<typeof environmentModuleGraphs>[0];
}

test('rule: invalidateModuleNode forwards Vite parameters unchanged', () => {
  const { graph, calls } = fakeGraph([{ id: '/app/a.tsx' }]);
  const seen = new Set<FakeNode>();
  invalidateModuleNode(
    graph,
    { id: '/app/a.tsx' },
    {
      seen,
      timestamp: 42,
      isHmr: true,
      softInvalidate: true,
    },
  );
  expect(calls).toEqual([
    { node: '/app/a.tsx', seen, timestamp: 42, isHmr: true, softInvalidate: true },
  ]);
  // A plain invalidation passes nothing, so Vite applies its own defaults.
  invalidateModuleNode(graph, { id: '/app/a.tsx' });
  expect(calls[1]).toEqual({
    node: '/app/a.tsx',
    seen: undefined,
    timestamp: undefined,
    isHmr: undefined,
    softInvalidate: undefined,
  });
});

test('rule: invalidateModuleGraphId answers hit/miss instead of throwing', () => {
  const { graph, calls } = fakeGraph([{ id: 'virtual-entry' }]);
  expect(invalidateModuleGraphId(graph, 'virtual-entry')).toBe(true);
  expect(invalidateModuleGraphId(graph, '/app/never-parsed.tsx')).toBe(false);
  expect(calls.map((call) => call.node)).toEqual(['virtual-entry']);
});

test('rule: invalidateModuleFile drops every node a file maps to and collects ids', () => {
  const nodes: FakeNode[] = [
    { id: '/app/route.tsx', file: '/app/route.tsx' },
    { id: '/app/route.tsx?used', file: '/app/route.tsx' },
    { id: '/app/other.tsx', file: '/app/other.tsx' },
  ];
  const { graph, calls } = fakeGraph(
    nodes,
    new Map([['/app/route.tsx', new Set([nodes[0]!, nodes[1]!])]]),
  );
  const invalidated: string[] = [];
  invalidateModuleFile(graph, '/app/route.tsx', invalidated);
  expect(calls.map((call) => call.node)).toEqual(['/app/route.tsx', '/app/route.tsx?used']);
  expect(invalidated).toEqual(['/app/route.tsx', '/app/route.tsx?used']);
});

test('rule: a host spelling mismatch falls back to real-path identity, never virtual ids', () => {
  const nodes: FakeNode[] = [
    { id: '/app/route.tsx' },
    { id: '\0open-mdx:/app/route.tsx.tsx' },
    { id: '/app/other.tsx' },
  ];
  // The graph has no `getModulesByFile` answer for the resolved file spelling
  // (the watcher hands the real path, the graph keys a normalized one).
  const { graph, calls } = fakeGraph(nodes);
  invalidateModuleFile(graph, '/app/route.tsx');
  expect(calls.map((call) => call.node)).toEqual(['/app/route.tsx']);
});

test('rule: no matching node is a no-op (not an error)', () => {
  const { graph, calls } = fakeGraph([]);
  invalidateModuleFile(graph, '/app/never-parsed.tsx');
  expect(calls).toEqual([]);
});

test('rule: every Vite environment graph participates, not only the union view', () => {
  const client = fakeGraph([{ id: 'entry' }]);
  const ssr = fakeGraph([{ id: 'entry' }]);
  const server = fakeServer(client.graph, ssr.graph);
  expect(environmentModuleGraphs(server)).toHaveLength(2);
  const dropped = invalidateEnvironmentModules(server, (id) => id === 'entry');
  expect(dropped).toBe(2);
  expect(client.calls).toHaveLength(1);
  expect(ssr.calls).toHaveLength(1);
});

test('rule: a file set is invalidated in every environment and its ids returned', () => {
  const clientNodes: FakeNode[] = [{ id: '/app/a.tsx' }];
  const ssrNodes: FakeNode[] = [{ id: '/app/a.tsx' }, { id: '/app/b.tsx' }];
  const client = fakeGraph(clientNodes, new Map([['/app/a.tsx', new Set(clientNodes)]]));
  const ssr = fakeGraph(ssrNodes, new Map([['/app/a.tsx', new Set([ssrNodes[0]!])]]));
  const server = fakeServer(client.graph, ssr.graph);
  const invalidated = invalidateEnvironmentModuleFiles(server, ['/app/a.tsx']);
  expect(invalidated).toEqual(['/app/a.tsx', '/app/a.tsx']);
  expect(client.calls).toHaveLength(1);
  expect(ssr.calls).toHaveLength(1);
});

/** Every production source file under a directory (recursive, no build output). */
function sourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(path));
    else if (entry.name.endsWith('.ts')) files.push(path);
  }
  return files;
}

test('guard: the Router package calls Vite invalidation ONLY through the helper', () => {
  const routerSrc = join(REPO_ROOT, 'packages/router/src');
  const raw: string[] = [];
  for (const file of sourceFiles(routerSrc)) {
    const relativePath = relative(REPO_ROOT, file);
    if (relativePath.endsWith('internal/module-graph-invalidation.ts')) continue;
    const source = readFileSync(file, 'utf8');
    // The operation itself, not a local helper name: `graph.invalidateModule(`.
    if (/\binvalidateModule\(/u.test(source)) raw.push(relativePath);
  }
  expect(raw).toEqual([]);
});

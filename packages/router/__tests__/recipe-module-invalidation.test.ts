/**
 * ADR-0185 HMR limitation regression (A18-01 / PR-02-C): a component module
 * OUTSIDE the islands dir that changes its ADMITTED EXPORT SURFACE must
 * re-derive the recipe graph in the dev watcher; the stale parent transform
 * must not keep serving the previous child-entry import until an islands-dir
 * event or a restart.
 *
 * Discriminating observables (RED on the pre-fix tree):
 *  - before the re-derive, `core.transform(island)` keeps emitting
 *    `__oe_component_Card` and `core.transform(child)` throws
 *    `OEIR_GENERATED_ELEMENT_RECIPE_EXPORT_MISSING` (the stale host admission);
 *  - after the child export rename and the watcher `change` event, the graph is
 *    re-derived: `core.transform(island)` reports the compiler's OWNED coded
 *    refusal (`OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_UNRESOLVED`) instead of
 *    emitting the stale import, the fact-consuming modules are invalidated in
 *    EVERY environment, and a full reload is requested — no islands-dir event,
 *    no restart;
 *  - a fact-preserving content edit re-derives but changes nothing: ordinary
 *    HMR only (no consumer invalidation, no extra reload), so PR-02-A's
 *    behaviour is preserved.
 */
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { CompiledElementError } from '@openelement/compiler';
import { createOpenPlugin } from '../src/vite/plugin.ts';
import { OpenElementBuildContext } from '../src/vite/build-context.ts';
import type { ModuleWalkResolver } from '../src/vite/internal/module-graph-walk.ts';
import { TestFileWatcher } from './test-watcher.ts';

const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'];

async function write(root: string, relative: string, content: string): Promise<string> {
  const file = join(root, relative);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content, 'utf8');
  return file;
}

function fixtureResolver(root: string): ModuleWalkResolver {
  return {
    resolve(specifier, importer) {
      if (!specifier.startsWith('.') || importer === undefined) return Promise.resolve(null);
      const base = join(dirname(importer), specifier);
      const target = [base, ...EXTENSIONS.map((extension) => `${base}${extension}`)].find(
        (candidate) => candidate.startsWith(root) && candidate !== importer,
      );
      return Promise.resolve(target === undefined ? null : { id: target });
    },
  };
}

const INDEX_ROUTE = `import { definePage } from '@openelement/router';
export default definePage({
  render() { return null; },
});
`;

const ISLAND = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
import { Card } from '../components/card.tsx';
export const openElement = defineIslandConfig({ hydrate: 'load', ssr: true, root: 'light' });
export default function Root() {
  return <div class="probe"><Card label="x" /></div>;
}
`;

const CHILD = `/** @jsxImportSource @openelement/element */
export function Card(props: { label: string }) {
  return <p class="card">{props.label}</p>;
}
`;

const CHILD_RENAMED = `/** @jsxImportSource @openelement/element */
export function CardPanel(props: { label: string }) {
  return <p class="card">{props.label}</p>;
}
`;

const CHILD_CONTENT_EDIT = `/** @jsxImportSource @openelement/element */
export function Card(props: { label: string }) {
  return <p class="card-v2">{props.label}</p>;
}
`;

interface ModuleGraphFake {
  getModuleById: (id: string) => { id: string } | undefined;
  getModulesByFile: (file: string) => Set<{ id: string }>;
  invalidateModule: (mod: { id: string }) => void;
  idToModuleMap: Map<string, { id: string }>;
}

interface Hooked {
  configResolved?: (config: unknown) => void;
  buildStart?: (this: unknown) => Promise<void>;
  configureServer?: (server: unknown) => Promise<void>;
  transform?: (this: unknown, code: string, id: string) => Promise<{ code: string } | null>;
}

function pluginContext(root: string, failClosed = true) {
  const resolver = fixtureResolver(root);
  return {
    resolve: resolver.resolve,
    error(message: unknown): never | undefined {
      if (!failClosed) return undefined;
      throw message instanceof Error ? message : new Error(String(message));
    },
  };
}

function createEnvironmentGraph(invalidated: string[]): ModuleGraphFake {
  const graph: ModuleGraphFake = {
    getModuleById: (id: string) => ({ id }),
    getModulesByFile: (file: string) => new Set([{ id: file }]),
    invalidateModule: (mod: { id: string }) => invalidated.push(mod.id),
    idToModuleMap: new Map<string, { id: string }>(),
  };
  return graph;
}

async function waitFor(predicate: () => boolean, what: string, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function waitForAsync(
  predicate: () => Promise<boolean>,
  what: string,
  timeoutMs = 3000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

let fixtureRoot: string;
let islandFile: string;
let childFile: string;
let previousCwd: string;
let plugins: Hooked[];
let clientInvalidated: string[];
let ssrInvalidated: string[];
let sent: unknown[];
let watcher: TestFileWatcher;
let configured: Promise<void>;

beforeAll(async () => {
  previousCwd = process.cwd();
  fixtureRoot = await realpath(await mkdtemp(join(tmpdir(), 'oe-recipe-invalidation-')));
  await write(fixtureRoot, 'package.json', JSON.stringify({ name: 'x', private: true }));
  islandFile = await write(fixtureRoot, 'app/islands/root.tsx', ISLAND);
  childFile = await write(fixtureRoot, 'app/components/card.tsx', CHILD);
  await write(fixtureRoot, 'app/routes/index.tsx', INDEX_ROUTE);
  process.chdir(fixtureRoot);
  const ctx = new OpenElementBuildContext({ routesDir: 'app/routes', islandsDir: 'app/islands' });
  plugins = createOpenPlugin(
    { routesDir: 'app/routes', islandsDir: 'app/islands' },
    ctx,
  ) as unknown as Hooked[];
  const core = plugins.find((plugin) => (plugin as { name?: string }).name === 'open:core')!;
  core.configResolved!({ root: fixtureRoot });
  await core.buildStart!.call(pluginContext(fixtureRoot));

  clientInvalidated = [];
  ssrInvalidated = [];
  sent = [];
  watcher = new TestFileWatcher();
  const server = {
    config: { root: fixtureRoot },
    watcher,
    hot: { send: (payload: unknown) => sent.push(payload) },
    moduleGraph: createEnvironmentGraph(clientInvalidated),
    environments: {
      client: { moduleGraph: createEnvironmentGraph(clientInvalidated) },
      ssr: { moduleGraph: createEnvironmentGraph(ssrInvalidated) },
    },
    httpServer: null,
    pluginContainer: { resolveId: () => Promise.resolve(null) },
  };
  configured = core.configureServer!(server);
  await configured;
});

afterAll(async () => {
  process.chdir(previousCwd);
  await rm(fixtureRoot, { recursive: true, force: true });
});

function corePlugin(): Hooked {
  return plugins.find((plugin) => (plugin as { name?: string }).name === 'open:core')!;
}

test('child export rename re-derives the graph and fails closed with the owned diagnostic', async () => {
  const core = corePlugin();
  // Initial facts: the parent island composes the admitted child.
  const initial = await core.transform!.call(pluginContext(fixtureRoot), ISLAND, islandFile);
  expect(initial!.code).toContain(
    'import { __oe_component_Card as __oe_extComponent0 } from "../components/card.tsx";',
  );

  await write(fixtureRoot, 'app/components/card.tsx', CHILD_RENAMED);
  watcher.emit('change', childFile);

  // The fresh-facts probe: the compiler's OWNED refusal at the authored tag.
  // With stale facts this transform returns the stale import instead (RED).
  await waitFor(
    () => clientInvalidated.includes(islandFile) && ssrInvalidated.includes(islandFile),
    'the island transform to be invalidated in both environments',
  );
  let thrown: unknown;
  try {
    await core.transform!.call(pluginContext(fixtureRoot, false), ISLAND, islandFile);
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(CompiledElementError);
  expect((thrown as CompiledElementError).diagnostics[0]!.code).toBe(
    'OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_UNRESOLVED',
  );
  // The child is no longer admitted as a recipe module: it re-compiles through
  // the server lane instead of failing closed on the stale admission (RED).
  const childResult = await core.transform!.call(
    pluginContext(fixtureRoot),
    CHILD_RENAMED,
    childFile,
  );
  expect(childResult!.code).not.toContain('__oe_component_');
  expect(sent).toEqual([{ type: 'full-reload' }]);
});

test('a fact-preserving content edit keeps ordinary HMR (no consumer invalidation)', async () => {
  const core = corePlugin();
  // Restore the admitted child and let the watcher re-derive back to the
  // original facts before opening the negative control.
  await write(fixtureRoot, 'app/components/card.tsx', CHILD);
  watcher.emit('change', childFile);
  await waitForAsync(async () => {
    try {
      const result = await core.transform!.call(pluginContext(fixtureRoot), ISLAND, islandFile);
      return result!.code.includes('__oe_component_Card');
    } catch {
      return false;
    }
  }, 'the graph to re-derive back to the admitted child');
  await new Promise((resolve) => setTimeout(resolve, 150));

  clientInvalidated.length = 0;
  ssrInvalidated.length = 0;
  sent.length = 0;

  await write(fixtureRoot, 'app/components/card.tsx', CHILD_CONTENT_EDIT);
  watcher.emit('change', childFile);
  await new Promise((resolve) => setTimeout(resolve, 200));

  // A content-only edit leaves every derived fact identical: the island
  // (fact consumer) must NOT be invalidated and NO reload may be requested —
  // ordinary module HMR owns this update (PR-02-A's behaviour).
  expect(clientInvalidated).not.toContain(islandFile);
  expect(ssrInvalidated).not.toContain(islandFile);
  expect(sent).toEqual([]);
  const transformed = await core.transform!.call(
    pluginContext(fixtureRoot),
    CHILD_CONTENT_EDIT,
    childFile,
  );
  expect(transformed!.code).toContain('card-v2');
});

/**
 * ADR-0185 D-1/D-2 (PR2 B4) — the Router DEV transform consumes the recipe
 * graph.
 *
 * The dev host is NOT the Vite compiler plugin: `open:core`'s transform calls
 * the compiler lane entries directly (`compileGeneratedElementCrossModuleIfAdmitted`,
 * `compileGeneratedRecipeModuleIfAdmitted`), so the host facts have to be
 * produced by the plugin instance itself. This suite drives the REAL
 * `createOpenPlugin()` hooks against a temp fixture: `buildStart` scans the
 * island entries' import graph through the captured resolver, and the transform
 * then compiles an island importing a child (one static import row), compiles
 * the child as a content-only recipe module, and refuses a cross-module cycle at
 * the child's authored import.
 */

import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { CompiledElementError } from '@openelement/compiler';
import type { ModuleWalkResolver } from '../src/vite/internal/module-graph-walk.ts';
import { OpenElementBuildContext } from '../src/vite/build-context.ts';
import { createOpenPlugin } from '../src/vite/plugin.ts';

const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'];

async function write(root: string, relative: string, content: string): Promise<string> {
  const file = join(root, relative);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content, 'utf8');
  return file;
}

/** A relative-only resolver over the fixture files (the bundler's job, inlined). */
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

interface HookedPlugin {
  name?: string;
  configResolved?: (config: unknown) => void;
  buildStart?: (this: unknown) => Promise<void>;
  transform?: (this: unknown, code: string, id: string) => Promise<{ code: string } | null>;
}

/**
 * A Vite-ish plugin context: resolution + the error channel. `failClosed: true`
 * mirrors Vite's `this.error` (throws); `failClosed: false` records instead, so
 * the hook's own `throw error` re-raises the typed `CompiledElementError` the
 * assertion inspects.
 */
function pluginContext(
  root: string,
  failClosed = true,
): {
  resolve: ModuleWalkResolver['resolve'];
  error: (message: unknown) => never | undefined;
} {
  const resolver = fixtureResolver(root);
  return {
    resolve: resolver.resolve,
    error(message: unknown): never | undefined {
      if (!failClosed) return undefined;
      throw message instanceof Error ? message : new Error(String(message));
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
import { Card } from '../components/child.tsx';

export const openElement = defineIslandConfig({ hydrate: 'load', ssr: true, root: 'light' });

export default function Root() {
  return <article class="dev-root"><Card label="dev" /></article>;
}
`;

const CHILD = `/** @jsxImportSource @openelement/element */
export function Card(props: { label: string }) {
  return <p class="child-label">{props.label}</p>;
}
`;

let fixtureRoot: string;
let islandFile: string;
let childFile: string;
let previousCwd: string;
let plugins: HookedPlugin[];

beforeAll(async () => {
  previousCwd = process.cwd();
  const created = await realpath(await mkdtemp(join(tmpdir(), 'oe-recipe-dev-')));
  fixtureRoot = created;
  await write(
    fixtureRoot,
    'package.json',
    JSON.stringify({ name: 'oe-recipe-dev', private: true }),
  );
  islandFile = await write(fixtureRoot, 'app/islands/dev-card.tsx', ISLAND);
  childFile = await write(fixtureRoot, 'app/components/child.tsx', CHILD);
  await write(fixtureRoot, 'app/routes/index.tsx', INDEX_ROUTE);
  process.chdir(fixtureRoot);
  const ctx = new OpenElementBuildContext({ routesDir: 'app/routes', islandsDir: 'app/islands' });
  plugins = createOpenPlugin(
    { routesDir: 'app/routes', islandsDir: 'app/islands' },
    ctx,
  ) as unknown as HookedPlugin[];
  const core = plugins.find((plugin) => plugin.name === 'open:core')!;
  // `configResolved` runs before `buildStart` in Vite; it is what anchors the
  // instance's stable module ids on the project root. The transform and the
  // recipe scan must derive the SAME ids, so the test runs it too.
  core.configResolved!({ root: fixtureRoot });
  await core.buildStart!.call(pluginContext(fixtureRoot));
});

afterAll(async () => {
  process.chdir(previousCwd);
  await rm(fixtureRoot, { recursive: true, force: true });
});

test('dev buildStart derives the recipe graph from the island import closure', async () => {
  const core = plugins.find((plugin) => plugin.name === 'open:core')!;
  // The scan ran inside buildStart; the transform is the observable consumer.
  const result = await core.transform!.call(pluginContext(fixtureRoot), ISLAND, islandFile);
  expect(result).not.toBeNull();
  // ONE static import row for the referenced child entry, through the authored
  // specifier; the call sites reference the imported alias.
  expect(result!.code).toContain(
    'import { __oe_component_Card as __oe_extComponent0 } from "../components/child.tsx";',
  );
  expect(result!.code).toContain('__oe_extComponent0.mount(');
  expect(result!.code).toContain('__oe_extComponent0.claim(');
  expect(result!.code).toContain('__oe_extComponent0.ssr(');
});

test('dev transform compiles the child as a content-only recipe module', async () => {
  const core = plugins.find((plugin) => plugin.name === 'open:core')!;
  const result = await core.transform!.call(pluginContext(fixtureRoot), CHILD, childFile);
  expect(result).not.toBeNull();
  expect(result!.code).toContain('export const __oe_component_Card = Object.freeze({');
  // Content-only: no element class, no shell import, no descriptor/default slot.
  expect(result!.code).not.toContain('customElements.define');
  expect(result!.code).not.toContain('generated-element/shell');
  expect(result!.code).not.toContain('export default');
});

test('dev transform refuses a cross-module cycle at the authored import', async () => {
  const cycleRoot = await realpath(await mkdtemp(join(tmpdir(), 'oe-recipe-dev-cycle-')));
  try {
    const cycleIsland = await write(
      cycleRoot,
      'app/islands/loop.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { defineIslandConfig } from '@openelement/router';\nimport { CyclA } from '../components/cycl-a.tsx';\nexport const openElement = defineIslandConfig({ hydrate: 'load', ssr: true, root: 'light' });\nexport default function Loop() { return <div><CyclA /></div>; }\n`,
    );
    await write(cycleRoot, 'app/routes/index.tsx', INDEX_ROUTE);
    const cyclA = await write(
      cycleRoot,
      'app/components/cycl-a.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { CyclB } from './cycl-b.tsx';\nexport function CyclA() { return <section><CyclB /></section>; }\n`,
    );
    await write(
      cycleRoot,
      'app/components/cycl-b.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { CyclA } from './cycl-a.tsx';\nexport function CyclB() { return <section><CyclA /></section>; }\n`,
    );
    process.chdir(cycleRoot);
    try {
      const ctx = new OpenElementBuildContext({
        routesDir: 'app/routes',
        islandsDir: 'app/islands',
      });
      const cyclePlugins = createOpenPlugin(
        { routesDir: 'app/routes', islandsDir: 'app/islands' },
        ctx,
      ) as unknown as HookedPlugin[];
      const core = cyclePlugins.find((plugin) => plugin.name === 'open:core')!;
      core.configResolved!({ root: cycleRoot });
      await core.buildStart!.call(pluginContext(cycleRoot));
      let thrown: unknown;
      try {
        await core.transform!.call(
          pluginContext(cycleRoot, false),
          await readFile(cyclA, 'utf8'),
          cyclA,
        );
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(CompiledElementError);
      const diagnostic = (thrown as CompiledElementError).diagnostics[0]!;
      expect(diagnostic.code).toBe('OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_CYCLE');
      expect(diagnostic.file).toBe('app/components/cycl-a.tsx');
      expect(diagnostic.line).toBe(2);
      expect(diagnostic.message).toContain(
        'app/components/cycl-a.tsx -> app/components/cycl-b.tsx -> app/components/cycl-a.tsx',
      );
      // The island entry the scan is rooted at is not itself a recipe module: the
      // cycle is reported for the composed modules, never for the seed.
      expect(diagnostic.file).toBe('app/components/cycl-a.tsx');
      expect(diagnostic.message).not.toContain('app/islands/loop.tsx');
      expect(cycleIsland.endsWith('app/islands/loop.tsx')).toBe(true);
    } finally {
      process.chdir(fixtureRoot);
    }
  } finally {
    await rm(cycleRoot, { recursive: true, force: true });
  }
});

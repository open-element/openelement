/**
 * ADR-0185 D-1/D-2/D-5/D-6 — the authoritative cross-module recipe graph
 * (PR2 B4). A pure scan test: the walk is driven by a `{resolve}` shim over a
 * REAL temp fixture on disk (the walk reads sources), so the derivation is
 * exercised without a Vite build.
 *
 * Pinned here: the recipe set is exactly the modules an island (or another
 * admitted recipe module) references as a JSX component; per-module component
 * lists; the per-import consumer root kinds; the stable-id resolver; cycle facts
 * pointing at each module's authored import; and the negatives — a reachable
 * module that only IMPORTS a component (never composes it) and a module outside
 * the island closure never become recipe modules.
 */

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { stableModuleId } from '@openelement/compiler';
import {
  RecipeModuleScanDiagnosticCode,
  scanRecipeModuleGraph,
  type RecipeModuleIslandSeed,
  type RecipeModuleGraphScan,
} from '../src/vite/internal/recipe-module-graph.ts';
import type { ModuleWalkResolver } from '../src/vite/internal/module-graph-walk.ts';

const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'];

/** Write one fixture file (parent dirs created). */
async function write(root: string, relative: string, content: string): Promise<string> {
  const file = join(root, relative);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content, 'utf8');
  return file;
}

/** A relative-only resolver over the known fixture files, like the bundler's. */
function fixtureResolver(root: string): ModuleWalkResolver {
  return {
    resolve(specifier, importer) {
      if (!specifier.startsWith('.') || importer === undefined) return Promise.resolve(null);
      const base = resolvePath(dirname(importer), specifier);
      const target = [base, ...EXTENSIONS.map((extension) => `${base}${extension}`)].find(
        (candidate) => candidate.startsWith(root) && candidate !== importer,
      );
      return Promise.resolve(target === undefined ? null : { id: target });
    },
  };
}

const ISLAND_ROOT = `/** @jsxImportSource @openelement/element */
import { Card } from '../components/child.tsx';
import { SecondNamed } from '../components/second.tsx';
export default function Root() {
  return <div class="island-root"><Card label="x" /><SecondNamed /></div>;
}
`;

const CHILD = `/** @jsxImportSource @openelement/element */
export function Card(props: { label: string }) {
  return <p class="child-label">{props.label}</p>;
}
`;

const SECOND_ISLAND = `/** @jsxImportSource @openelement/element */
import { Card } from '../components/child.tsx';
export function SecondNamed() {
  return <span class="second-named" />;
}
export default function Second() {
  return <div class="second-root"><Card label="y" /></div>;
}
`;

let fixtureRoot: string;
let islandFile: string;
let childFile: string;
let scan: RecipeModuleGraphScan;

/** One scan of the shared fixture, seeded with a light and a shadow island. */
function scanFixture(seeds: readonly RecipeModuleIslandSeed[]): Promise<RecipeModuleGraphScan> {
  return scanRecipeModuleGraph({
    root: fixtureRoot,
    resolve: fixtureResolver(fixtureRoot),
    islandSeeds: seeds,
  });
}

beforeAll(async () => {
  const created = await realpath(await mkdtemp(join(tmpdir(), 'oe-recipe-graph-')));
  fixtureRoot = created;
  islandFile = await write(fixtureRoot, 'app/components/root.tsx', ISLAND_ROOT);
  await write(fixtureRoot, 'app/components/second.tsx', SECOND_ISLAND);
  childFile = await write(fixtureRoot, 'app/components/child.tsx', CHILD);
  // Reachable from the island but NOT a recipe module: a helper the island
  // imports for a value, which only IMPORTS a component and never composes it.
  await write(
    fixtureRoot,
    'app/components/helper.ts',
    `import { Card } from './child.tsx';\nexport const format = (value: string): string => value + Card.name;\n`,
  );
  await write(
    fixtureRoot,
    'app/components/unreachable.tsx',
    `/** @jsxImportSource @openelement/element */\nimport { Card } from './child.tsx';\nexport function Unreachable() { return <Card label="no" />; }\n`,
  );
  const seeds: RecipeModuleIslandSeed[] = [
    { file: islandFile, rootKind: 'light' },
    { file: join(fixtureRoot, 'app/components/second.tsx'), rootKind: 'shadow' },
  ];
  scan = await scanFixture(seeds);
});

afterAll(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});

test('recipe set: only modules an island references as a JSX component', () => {
  const childStable = stableModuleId(childFile, fixtureRoot);
  expect(scan.modules.has(childStable)).toBe(true);
  // Two islands reference the SAME child: one module identity, one entry in the
  // emitted graph, two consuming roots.
  expect(scan.recipeModuleCount).toBe(1);
  expect(scan.modules.get(childStable)?.components).toEqual(['Card']);
  expect(scan.modules.get(childStable)?.consumers).toEqual(['light', 'shadow']);
  // Negative: a reachable helper that imports a component but never composes it
  // is NOT a recipe module, and neither is the module behind its value import.
  expect(
    scan.modules.has(stableModuleId(join(fixtureRoot, 'app/components/helper.ts'), fixtureRoot)),
  ).toBe(false);
  expect(
    scan.modules.has(
      stableModuleId(join(fixtureRoot, 'app/components/unreachable.tsx'), fixtureRoot),
    ),
  ).toBe(false);
});

test('resolver: authored specifier + importer stable id answers the recipe fact', () => {
  const islandStable = stableModuleId(islandFile, fixtureRoot);
  const childStable = stableModuleId(childFile, fixtureRoot);
  expect(scan.resolve('../components/child.tsx', islandStable)).toEqual({
    moduleId: childStable,
    components: ['Card'],
  });
  // An island target is a ROLE fact, not an unresolved module: the compiler owns
  // the role-conflict diagnostic.
  expect(scan.resolve('../components/second.tsx', islandStable)).toEqual({
    moduleId: stableModuleId(join(fixtureRoot, 'app/components/second.tsx'), fixtureRoot),
    components: [],
    island: true,
  });
  // The resolver never guesses beyond the walked graph.
  expect(scan.resolve('../components/unreachable.tsx', islandStable)).toBeNull();
});

test('no islands → no facts and no walk edges', async () => {
  const empty = await scanFixture([]);
  expect(empty.recipeModuleCount).toBe(0);
  expect(empty.modules.size).toBe(0);
  expect(empty.edges).toEqual([]);
  expect(empty.resolve('anything', 'anywhere')).toBeNull();
  expect(empty.notes).toEqual([]);
});

test('cycle: each module on the cycle carries its authored import and the chain', async () => {
  const cycleRoot = await realpath(await mkdtemp(join(tmpdir(), 'oe-recipe-cycle-')));
  try {
    const cycleIsland = await write(
      cycleRoot,
      'app/components/loop.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { CyclA } from '../components/cycl-a.tsx';\nexport default function Loop() { return <div><CyclA /></div>; }\n`,
    );
    await write(
      cycleRoot,
      'app/components/cycl-a.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { CyclB } from './cycl-b.tsx';\nexport function CyclA() { return <section><CyclB /></section>; }\n`,
    );
    await write(
      cycleRoot,
      'app/components/cycl-b.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { CyclA } from './cycl-a.tsx';\nexport function CyclB() { return <section><CyclA /></section>; }\n`,
    );
    // The shadow root reaches A before the light root reaches B via Bridge.
    // Both kinds must travel around the cycle, even after A was first visited.
    const otherIsland = await write(
      cycleRoot,
      'app/components/other.tsx',
      `import { Bridge } from '../components/late-bridge.tsx';
       export default function Other() { return <Bridge />; }`,
    );
    const bridge = await write(
      cycleRoot,
      'app/components/late-bridge.tsx',
      `import { CyclB } from './cycl-b.tsx';
       export function Bridge() { return <CyclB />; }`,
    );
    const seeds = [
      { file: cycleIsland, rootKind: 'shadow' },
      { file: otherIsland, rootKind: 'light' },
    ] as const;
    const scanCycle = (islandSeeds: readonly RecipeModuleIslandSeed[]) =>
      scanRecipeModuleGraph({ root: cycleRoot, resolve: fixtureResolver(cycleRoot), islandSeeds });
    const cycle = await scanCycle(seeds);
    const aStable = stableModuleId(join(cycleRoot, 'app/components/cycl-a.tsx'), cycleRoot);
    const bStable = stableModuleId(join(cycleRoot, 'app/components/cycl-b.tsx'), cycleRoot);
    expect(cycle.recipeModuleCount).toBe(3);
    expect(cycle.modules.get(stableModuleId(bridge, cycleRoot))?.consumers).toEqual(['light']);
    expect(cycle.modules.get(aStable)?.consumers).toEqual(['light', 'shadow']);
    expect(cycle.modules.get(bStable)?.consumers).toEqual(['light', 'shadow']);
    expect((await scanCycle([...seeds].reverse())).factsKey).toBe(cycle.factsKey);
    expect(cycle.modules.get(aStable)?.cycle).toEqual({
      specifier: './cycl-b.tsx',
      imported: 'CyclB',
      chain: [aStable, bStable, aStable],
    });
    expect(cycle.modules.get(bStable)?.cycle).toEqual({
      specifier: './cycl-a.tsx',
      imported: 'CyclA',
      chain: [aStable, bStable, aStable],
    });
    expect(cycle.edges).toHaveLength(5);
    expect(cycle.edges).toContainEqual({
      importerModuleId: aStable,
      specifier: './cycl-b.tsx',
      imported: 'CyclB',
      targetModuleId: bStable,
    });
    expect(cycle.edges).toContainEqual({
      importerModuleId: bStable,
      specifier: './cycl-a.tsx',
      imported: 'CyclA',
      targetModuleId: aStable,
    });
  } finally {
    await rm(cycleRoot, { recursive: true, force: true });
  }
});

test('forwarded locals keep lexical identity and diagnostic precedence within one barrel', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'oe-recipe-forwarded-')));
  try {
    const island = await write(
      root,
      'island.tsx',
      `import { First, Second } from './barrel.ts';
export default function Root() { return <section><First /><Second /></section>; }
`,
    );
    await write(
      root,
      'child.tsx',
      `export function Left() { return <b>left</b>; }
export function Right() { return <i>right</i>; }
`,
    );
    const forwarded = `import { Left as LeftLocal, Right as RightLocal } from './child.tsx';
export { LeftLocal as First, RightLocal as Second };
`;
    const scanBarrel = async (body: string) => {
      await write(root, 'barrel.ts', forwarded + body);
      return scanRecipeModuleGraph({
        root,
        resolve: fixtureResolver(root),
        islandSeeds: [{ file: island, rootKind: 'shadow' }],
      });
    };

    const shadowed = await scanBarrel(
      'export const ordinary = (LeftLocal: string, RightLocal: string) => ({ LeftLocal, RightLocal });',
    );
    expect(shadowed.edges.map(({ imported }) => imported)).toEqual(['First', 'Second']);
    expect([...shadowed.reexports.get('barrel.ts')!.keys()]).toEqual(['First', 'Second']);

    await expect(
      scanBarrel(
        'export const shadow = (LeftLocal: string) => LeftLocal;\nexport const ordinary = { RightLocal };',
      ),
    ).rejects.toThrow(
      /barrel\.ts:4:27 - OEIR_LEAF_UNSUPPORTED_COMPONENT: forwarded component 'RightLocal'/,
    );
    await expect(scanBarrel('export const ordinary = [RightLocal, LeftLocal];')).rejects.toThrow(
      /barrel\.ts:3:38 - OEIR_LEAF_UNSUPPORTED_COMPONENT: forwarded component 'LeftLocal'/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('truncated walk is reported on the result', async () => {
  const truncated = await scanRecipeModuleGraph({
    root: fixtureRoot,
    resolve: fixtureResolver(fixtureRoot),
    islandSeeds: [{ file: islandFile, rootKind: 'light' }],
    maxModules: 1,
  });
  expect(truncated.notes.map((note) => note.code)).toContain(
    RecipeModuleScanDiagnosticCode.MODULE_BOUND_EXCEEDED,
  );
});

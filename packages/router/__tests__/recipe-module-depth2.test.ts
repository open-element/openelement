/**
 * A18-06 / #1818 — the recipe graph's transitive closure (depth-2) and the
 * `props.children` fact.
 *
 * The graph walk already admitted a module an "island or another already-admitted
 * recipe module" references; this suite pins that depth-2 closure end to end
 * (island → child → grandchild), the consumer-root-kind propagation through the
 * second edge, the children fact the parent needs to fail closed on a
 * children-less reference, and the dev invalidation identity that fact joins.
 */

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { stableModuleId } from '@openelement/compiler';
import {
  scanRecipeModuleGraph,
  type RecipeModuleGraphScan,
} from '../src/vite/internal/recipe-module-graph.ts';
import type { ModuleWalkResolver } from '../src/vite/internal/module-graph-walk.ts';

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
      const base = resolvePath(dirname(importer), specifier);
      const target = [base, ...EXTENSIONS.map((extension) => `${base}${extension}`)].find(
        (candidate) => candidate.startsWith(root) && candidate !== importer,
      );
      return Promise.resolve(target === undefined ? null : { id: target });
    },
  };
}

const ISLAND_ROOT = `/** @jsxImportSource @openelement/element */
import { Mid } from '../components/mid.tsx';
export default function Root() {
  return <div class="root"><Mid label="x" /></div>;
}
`;

const MID = `/** @jsxImportSource @openelement/element */
import { Leaf } from './grand.tsx';
export function Mid(props: { label: string }) {
  return <section class="mid"><Leaf label={props.label} /></section>;
}
`;

/** A children-projecting export next to a plain one, in the SAME deep module. */
const GRAND = `/** @jsxImportSource @openelement/element */
export function Leaf(props: { label: string }) {
  return <i class="leaf">{props.label}</i>;
}
export function Frame(props: { label: string }) {
  return <div class="frame">{props.label}{props.children}</div>;
}
`;

let fixtureRoot: string;
let islandFile: string;
let scan: RecipeModuleGraphScan;
const stable = (relative: string): string =>
  stableModuleId(join(fixtureRoot, relative), fixtureRoot);

beforeAll(async () => {
  const created = await realpath(await mkdtemp(join(tmpdir(), 'oe-recipe-depth2-')));
  fixtureRoot = created;
  islandFile = await write(fixtureRoot, 'app/components/root.tsx', ISLAND_ROOT);
  await write(fixtureRoot, 'app/components/mid.tsx', MID);
  await write(fixtureRoot, 'app/components/grand.tsx', GRAND);
  scan = await scanRecipeModuleGraph({
    root: fixtureRoot,
    resolve: fixtureResolver(fixtureRoot),
    islandSeeds: [{ file: islandFile, rootKind: 'light' }],
  });
});

afterAll(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});

test('the second import edge admits the grandchild as a recipe module too', () => {
  // island → mid, mid → grand: the closure is transitive, so both are admitted
  // with the components each edge references.
  expect(scan.recipeModuleCount).toBe(2);
  expect(scan.modules.get(stable('app/components/mid.tsx'))?.components).toEqual(['Mid']);
  expect(scan.modules.get(stable('app/components/grand.tsx'))?.components).toEqual(['Leaf']);
  // The consumer root kind propagates through the second edge (the sheet scope
  // attribution rule is a fact of the importing root, two hops away).
  expect(scan.modules.get(stable('app/components/mid.tsx'))?.consumers).toEqual(['light']);
  expect(scan.modules.get(stable('app/components/grand.tsx'))?.consumers).toEqual(['light']);
});

test('the parent-side resolver answers the child module’s own import', () => {
  const midStable = stable('app/components/mid.tsx');
  expect(scan.resolve('./grand.tsx', midStable)).toEqual({
    moduleId: stable('app/components/grand.tsx'),
    components: ['Leaf'],
  });
  // The same specifier from the island is NOT what it resolves to: resolution is
  // per importer, never global.
  expect(scan.resolve('./grand.tsx', stable('app/components/root.tsx'))).toBeNull();
});

test('the fact describes the ADMITTED exports only', () => {
  // `Frame` projects children but no edge references it, so it is not an
  // admitted component and must not appear in either fact: a parent can only
  // reference what the graph admitted.
  const grandAdmission = scan.modules.get(stable('app/components/grand.tsx'));
  expect(grandAdmission?.components).toEqual(['Leaf']);
  expect(grandAdmission?.children).toBeUndefined();
  const grandFact = scan.resolve('./grand.tsx', stable('app/components/mid.tsx'));
  expect(grandFact?.components).toEqual(['Leaf']);
  expect(grandFact?.children).toBeUndefined();
});

test('a children-projecting export that the graph references carries the fact', async () => {
  // Rewrite the graph so the island's chain actually references `Frame`, then
  // rescan: the resolver answer must name it, or the parent could not fail
  // closed on a children-less reference.
  const frameRoot = await realpath(await mkdtemp(join(tmpdir(), 'oe-recipe-depth2-frame-')));
  try {
    const frameIsland = await write(
      frameRoot,
      'app/components/root.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { Mid } from '../components/mid.tsx';\nexport default function Root() { return <div><Mid label="x"><b>kid</b></Mid></div>; }\n`,
    );
    await write(
      frameRoot,
      'app/components/mid.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { Frame } from './grand.tsx';\nexport function Mid(props: { label: string }) {\n  return <section><Frame label={props.label}><i>{props.label}</i></Frame></section>;\n}\n`,
    );
    await write(
      frameRoot,
      'app/components/grand.tsx',
      `/** @jsxImportSource @openelement/element */\nexport function Frame(props: { label: string }) {\n  return <div class="frame">{props.label}{props.children}</div>;\n}\n`,
    );
    const frameScan = await scanRecipeModuleGraph({
      root: frameRoot,
      resolve: fixtureResolver(frameRoot),
      islandSeeds: [{ file: frameIsland, rootKind: 'light' }],
    });
    const midStable = stableModuleId(join(frameRoot, 'app/components/mid.tsx'), frameRoot);
    expect(frameScan.resolve('./grand.tsx', midStable)).toEqual({
      moduleId: stableModuleId(join(frameRoot, 'app/components/grand.tsx'), frameRoot),
      components: ['Frame'],
      children: ['Frame'],
    });
    // The facts identity includes the children fact: a change in which exports
    // project must invalidate the modules compiled from the old facts.
    const keyWithChildren = frameScan.factsKey;
    await write(
      frameRoot,
      'app/components/grand.tsx',
      `/** @jsxImportSource @openelement/element */\nexport function Frame(props: { label: string }) {\n  return <div class="frame">{props.label}</div>;\n}\n`,
    );
    const withoutChildren = await scanRecipeModuleGraph({
      root: frameRoot,
      resolve: fixtureResolver(frameRoot),
      islandSeeds: [{ file: frameIsland, rootKind: 'light' }],
    });
    expect(withoutChildren.resolve('./grand.tsx', midStable)).toEqual({
      moduleId: stableModuleId(join(frameRoot, 'app/components/grand.tsx'), frameRoot),
      components: ['Frame'],
    });
    expect(withoutChildren.factsKey).not.toBe(keyWithChildren);
  } finally {
    await rm(frameRoot, { recursive: true, force: true });
  }
});

test('a depth-2 cycle is refused with each module’s authored import', async () => {
  const cycleRoot = await realpath(await mkdtemp(join(tmpdir(), 'oe-recipe-depth2-cycle-')));
  try {
    const cycleIsland = await write(
      cycleRoot,
      'app/components/loop.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { A } from '../components/a.tsx';\nexport default function Loop() { return <div><A /></div>; }\n`,
    );
    await write(
      cycleRoot,
      'app/components/a.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { B } from './b.tsx';\nexport function A() { return <section><B /></section>; }\n`,
    );
    await write(
      cycleRoot,
      'app/components/b.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { C } from './c.tsx';\nexport function B() { return <section><C /></section>; }\n`,
    );
    await write(
      cycleRoot,
      'app/components/c.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { A } from './a.tsx';\nexport function C() { return <section><A /></section>; }\n`,
    );
    const cycle = await scanRecipeModuleGraph({
      root: cycleRoot,
      resolve: fixtureResolver(cycleRoot),
      islandSeeds: [{ file: cycleIsland, rootKind: 'light' }],
    });
    const aStable = stableModuleId(join(cycleRoot, 'app/components/a.tsx'), cycleRoot);
    const bStable = stableModuleId(join(cycleRoot, 'app/components/b.tsx'), cycleRoot);
    const cStable = stableModuleId(join(cycleRoot, 'app/components/c.tsx'), cycleRoot);
    expect(cycle.recipeModuleCount).toBe(3);
    // Every module on the three-hop cycle carries the authored import that
    // contributes its own edge, and the chain is the cycle itself.
    expect(cycle.modules.get(aStable)?.cycle).toEqual({
      specifier: './b.tsx',
      imported: 'B',
      chain: [aStable, bStable, cStable, aStable],
    });
    expect(cycle.modules.get(bStable)?.cycle?.specifier).toBe('./c.tsx');
    expect(cycle.modules.get(cStable)?.cycle?.specifier).toBe('./a.tsx');
  } finally {
    await rm(cycleRoot, { recursive: true, force: true });
  }
});

test('a recipe module that is also an island stays out of the recipe set (role fact)', async () => {
  // The island's import target that is ALSO seeded as an island is never turned
  // into a recipe module: the resolver answers the role fact and the compiler
  // owns the MODULE_ROLE_CONFLICT diagnostic.
  const roleRoot = await realpath(await mkdtemp(join(tmpdir(), 'oe-recipe-depth2-role-')));
  try {
    const roleIsland = await write(
      roleRoot,
      'app/components/root.tsx',
      `/** @jsxImportSource @openelement/element */\nimport { Other } from './other.tsx';\nexport default function Root() { return <div><Other /></div>; }\n`,
    );
    const otherIsland = await write(
      roleRoot,
      'app/components/other.tsx',
      `/** @jsxImportSource @openelement/element */\nexport function Other() { return <span />; }\nexport default function OtherRoot() { return <div />; }\n`,
    );
    const role = await scanRecipeModuleGraph({
      root: roleRoot,
      resolve: fixtureResolver(roleRoot),
      islandSeeds: [
        { file: roleIsland, rootKind: 'light' },
        { file: otherIsland, rootKind: 'light' },
      ],
    });
    const otherStable = stableModuleId(otherIsland, roleRoot);
    expect(role.modules.has(otherStable)).toBe(false);
    expect(role.resolve('./other.tsx', stableModuleId(roleIsland, roleRoot))).toEqual({
      moduleId: otherStable,
      components: [],
      island: true,
    });
  } finally {
    await rm(roleRoot, { recursive: true, force: true });
  }
});

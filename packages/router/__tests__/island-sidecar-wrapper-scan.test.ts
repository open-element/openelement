/**
 * The full island scan must read the sidecar through the same pure type
 * wrappers the low-level reader does.
 *
 * `scanIslandMeta` is the ONE producer behind both the dev server's island
 * rescan (`rescanIslands` → `scanIslandsIntoCtx`) and the production build's
 * `buildStart` island scan, and it is the producer of the build-time style
 * declaration carrier (`island-style-declarations.ts`) the client style plan
 * consumes. It calls `readIslandConfig` with no try/catch, so a spelling the
 * low-level reader refuses ABORTS the whole scan — every island in the app
 * loses its metadata, not just the one module.
 *
 * This suite pins the low-level-vs-full-application difference: the same
 * light-root generated island, spelled with a pure type wrapper, must scan to
 * the SAME record and register the SAME style declaration as the bare spelling.
 *
 * Only existing surfaces are asserted: `scanIslands`, `scanIslandMeta` and the
 * style-declaration carrier. No new exported helper and no new public entry
 * point is required by this file.
 */
const styleContext = {};

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import process from 'node:process';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  islandStyleDeclarationFor,
  islandStyleDeclarations,
} from '../src/vite/internal/island-style-declarations.ts';
import { scanIslandMeta, scanIslands } from '../src/vite/internal/ssg/island-scanner.ts';

const SIDECAR_BODY = `{ root: 'light', hydrate: 'idle', ssr: false, styles: ['./profile-card.css'] }`;

/** The bare spelling plus the pure type wrappers that evaluate identically. */
const SPELLINGS: ReadonlyArray<readonly [label: string, call: string]> = [
  ['bare', `defineIslandConfig(${SIDECAR_BODY})`],
  ['non-null assertion on the whole call', `defineIslandConfig(${SIDECAR_BODY})!`],
  ['non-null assertion on the object argument', `defineIslandConfig(${SIDECAR_BODY}!)`],
  [
    'non-null assertion on a field inside the object',
    `defineIslandConfig(${SIDECAR_BODY.replace(`root: 'light'`, `root: 'light'!`)})`,
  ],
  ['parentheses around the whole call', `(defineIslandConfig(${SIDECAR_BODY}))`],
  ['as const on the object argument', `defineIslandConfig(${SIDECAR_BODY} as const)`],
  [
    'satisfies IslandConfig on the whole call',
    `defineIslandConfig(${SIDECAR_BODY}) satisfies IslandConfig`,
  ],
];

/** Pure object sidecar spellings (canonical): no helper call is involved. */
const OBJECT_SPELLINGS: ReadonlyArray<readonly [label: string, initializer: string]> = [
  ['bare object', SIDECAR_BODY],
  ['parentheses around the object', `(${SIDECAR_BODY})`],
  ['as const on the object', `${SIDECAR_BODY} as const`],
  ['satisfies IslandConfig on the object', `${SIDECAR_BODY} satisfies IslandConfig`],
  ['non-null assertion on the object', `(${SIDECAR_BODY})!`],
  ['as const with a non-null assertion', `(${SIDECAR_BODY} as const)!`],
];

function islandSource(call: string): string {
  return `import { defineIslandConfig } from '@openelement/router';
import type { IslandConfig } from '@openelement/router';

export const openElement = ${call};
function ProfileCard() {
  return <div class="card"><slot></slot></div>;
}
export default ProfileCard;
`;
}

function objectIslandSource(initializer: string): string {
  return `import type { IslandConfig } from '@openelement/router';
export const openElement = ${initializer};
function ProfileCard() {
  return <div class="card"><slot></slot></div>;
}
export default ProfileCard;
`;
}

const cleanupDirs: string[] = [];
const originalCwd = process.cwd();

afterEach(async () => {
  process.chdir(originalCwd);
  for (const dir of cleanupDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** One temp project whose single island carries `source`; returns a scan runner. */
async function scanProject(source: string): Promise<{
  root: string;
  islandsRoot: string;
  scan: () => Promise<Awaited<ReturnType<typeof scanIslandMeta>>>;
}> {
  const root = realpathSync(await mkdtemp(join(tmpdir(), 'oe-island-wrapper-scan-')));
  cleanupDirs.push(root);
  const islandsRoot = join(root, 'app', 'islands');
  await mkdir(islandsRoot, { recursive: true });
  await writeFile(join(islandsRoot, 'profile-card.tsx'), source, 'utf8');
  process.chdir(root);
  return {
    root,
    islandsRoot,
    scan: async () => {
      const islandFiles = await scanIslands(islandsRoot);
      return scanIslandMeta(
        islandsRoot,
        islandFiles,
        undefined,
        undefined,
        undefined,
        styleContext,
      );
    },
  };
}

/** The scan facts that must not depend on how the sidecar call was spelled. */
function spellingFacts(meta: Awaited<ReturnType<typeof scanIslandMeta>>): unknown {
  const record = meta['profile-card'] as Record<string, unknown> | undefined;
  expect(record, 'the island must be visible to the scan').toBeDefined();
  return {
    root: record!.root,
    ssr: record!.ssr,
    dsd: record!.dsd,
    hydrate: record!.hydrate,
    styles: record!.styles,
    reason: record!.reason,
  };
}

test('control: the bare spelling scans and registers its style declaration', async () => {
  const { root, scan } = await scanProject(islandSource(SPELLINGS[0]![1]));
  const meta = await scan();
  expect(spellingFacts(meta)).toMatchObject({ root: 'light', hydrate: 'idle', ssr: false });
  const declarations = islandStyleDeclarations(styleContext);
  expect(declarations).toHaveLength(1);
  expect(declarations[0]!.specifiers).toEqual(['./profile-card.css']);
  expect(declarations[0]!.root).toBe('light');
  const absoluteModuleId = join(root, 'app', 'islands', 'profile-card.tsx').replaceAll('\\', '/');
  expect(islandStyleDeclarationFor(styleContext, absoluteModuleId)).toBe(declarations[0]);
});

test('every pure type wrapper scans to the same island record as the bare spelling', async () => {
  const baseline = spellingFacts(await (await scanProject(islandSource(SPELLINGS[0]![1]))).scan());
  expect(baseline).toMatchObject({ root: 'light', hydrate: 'idle', ssr: false });
  for (const [label, call] of SPELLINGS.slice(1)) {
    const facts = spellingFacts(await (await scanProject(islandSource(call))).scan());
    expect(facts, label).toEqual(baseline);
  }
});

test('every pure type wrapper registers the same build-time style declaration', async () => {
  for (const [label, call] of SPELLINGS) {
    const { root, scan } = await scanProject(islandSource(call));
    await scan();
    const declarations = islandStyleDeclarations(styleContext);
    expect(declarations, label).toHaveLength(1);
    const declaration = declarations[0]!;
    expect(declaration.tagName, label).toBe('profile-card');
    expect(declaration.filePath, label).toBe('profile-card.tsx');
    expect(declaration.specifiers, label).toEqual(['./profile-card.css']);
    expect(declaration.root, label).toBe('light');
    const absoluteModuleId = join(root, 'app', 'islands', 'profile-card.tsx').replaceAll('\\', '/');
    expect(islandStyleDeclarationFor(styleContext, absoluteModuleId), label).toBe(declaration);
  }
});

test('every pure object sidecar wrapper scans to the same island record as the bare spelling', async () => {
  const baseline = spellingFacts(
    await (await scanProject(objectIslandSource(OBJECT_SPELLINGS[0]![1]))).scan(),
  );
  expect(baseline).toMatchObject({ root: 'light', hydrate: 'idle', ssr: false });
  for (const [label, initializer] of OBJECT_SPELLINGS.slice(1)) {
    const facts = spellingFacts(await (await scanProject(objectIslandSource(initializer))).scan());
    expect(facts, label).toEqual(baseline);
  }
});

test('every pure object sidecar wrapper registers the same build-time style declaration', async () => {
  for (const [label, initializer] of OBJECT_SPELLINGS) {
    const { root, scan } = await scanProject(objectIslandSource(initializer));
    await scan();
    const declarations = islandStyleDeclarations(styleContext);
    expect(declarations, label).toHaveLength(1);
    const declaration = declarations[0]!;
    expect(declaration.tagName, label).toBe('profile-card');
    expect(declaration.filePath, label).toBe('profile-card.tsx');
    expect(declaration.specifiers, label).toEqual(['./profile-card.css']);
    expect(declaration.root, label).toBe('light');
    const absoluteModuleId = join(root, 'app', 'islands', 'profile-card.tsx').replaceAll('\\', '/');
    expect(islandStyleDeclarationFor(styleContext, absoluteModuleId), label).toBe(declaration);
  }
});

test('one wrapped sidecar must not blind the scan to the other islands', async () => {
  const root = realpathSync(await mkdtemp(join(tmpdir(), 'oe-island-wrapper-scan-')));
  cleanupDirs.push(root);
  const islandsRoot = join(root, 'app', 'islands');
  await mkdir(islandsRoot, { recursive: true });
  await writeFile(
    join(islandsRoot, 'profile-card.tsx'),
    islandSource(`defineIslandConfig(${SIDECAR_BODY})!`),
    'utf8',
  );
  await writeFile(
    join(islandsRoot, 'plain-card.tsx'),
    objectIslandSource(`{ root: 'light', hydrate: 'idle', ssr: false }`),
    'utf8',
  );
  process.chdir(root);
  const islandFiles = await scanIslands(islandsRoot);
  const meta = await scanIslandMeta(
    islandsRoot,
    islandFiles,
    undefined,
    undefined,
    undefined,
    styleContext,
  );
  expect(Object.keys(meta).sort()).toEqual(['plain-card', 'profile-card']);
  expect((meta['plain-card'] as Record<string, unknown>).hydrate).toBe('idle');
  expect((meta['profile-card'] as Record<string, unknown>).styles).toEqual(['./profile-card.css']);
});

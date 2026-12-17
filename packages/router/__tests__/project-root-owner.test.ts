/**
 * RK-02/R2 — the project root has ONE owner: Vite's resolved `root`
 * (`state.viteRoot`, assigned by `configResolved`). Nothing that scans or
 * watches the project tree may read `process.cwd()` for it.
 *
 * These rows are the non-server unit form of that contract: the route scanner
 * consumes its `root` anchor (it used to be a dead option, so a RELATIVE
 * routesDir silently read the cwd tree), and the scan-surface channels (CEM
 * detection, foreign-tag discovery) resolve against `state.viteRoot`. The
 * dev-server consumer form — `cwd != root` with NO `process.chdir`, startup
 * routes plus an added-route rescan — is `dev-project-root-owner.test.ts`.
 */
import { access, copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { ViteDevServer } from 'vite';
import { createOpenPluginState } from '../src/vite/plugin-config.ts';
import { projectRoot, resolveProjectRoot } from '../src/vite/internal/project-root.ts';
import { createConfigureServerHook } from '../src/vite/plugin-watch.ts';
import { scanRoutes } from '../src/vite/internal/ssg/route-scanner.ts';
import { attachPackageIslandHostIdentities } from '../src/vite/internal/ssg/package-island-decls.ts';
import { buildPackageIslandDecls } from '../src/vite/internal/ssg/island-scanner.ts';
import { readGeneratedElementHost } from '../src/vite/internal/ssg/generated-element-host-metadata.ts';
import { realPathKey } from '../src/vite/internal/real-path-key.ts';
import type { ForeignTagScanResult } from '../src/vite/internal/ssg/foreign-tag-scanner.ts';
import {
  scanCemClassificationsInto,
  scanForeignTagsInto,
} from '../src/vite/plugin-scan-surface.ts';

const PAGE = `import { definePage } from '@openelement/router';
export function ProbePage() {
  return <main>probe</main>;
}
export default definePage(ProbePage);
`;

const created: string[] = [];

/** A project tree that is NOT the process cwd (the scanner must not read cwd). */
async function makeProject(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'oe-project-root-'));
  created.push(dir);
  await mkdir(join(dir, 'app/routes'), { recursive: true });
  await mkdir(join(dir, 'app/islands'), { recursive: true });
  await writeFile(join(dir, 'app/routes/index.tsx'), PAGE);
  return realpath(dir);
}

afterEach(async () => {
  for (const dir of created.splice(0)) await rm(dir, { recursive: true, force: true });
});

test('project root follows Vite resolution and only falls back before configuration', () => {
  const state = createOpenPluginState({});
  expect(projectRoot(state)).toBe(process.cwd());
  expect(resolveProjectRoot(undefined)).toBe(process.cwd());
  expect(resolveProjectRoot('')).toBe(process.cwd());
  expect(join(resolveProjectRoot('app'))).toBe(join(process.cwd(), 'app'));
  state.viteRoot = join(process.cwd(), 'resolved');
  expect(projectRoot(state)).toBe(state.viteRoot);
});

test('scanRoutes: a relative routesDir anchors at options.root, not process.cwd()', async () => {
  const root = await makeProject();
  // The premise of the row: the project tree and the cwd are different trees.
  expect(process.cwd()).not.toEqual(root);

  const found = await scanRoutes('app/routes', '', { root });
  expect(found.map((entry) => entry.filePath)).toEqual(['index.tsx']);

  // Without the anchor the same relative spelling reads the cwd tree — the
  // defect the consumed option removes. (cwd/app/routes does not exist here.)
  expect(await scanRoutes('app/routes')).toEqual([]);
});

test('scanRoutes: an absolute routesDir is used as given even with a root anchor', async () => {
  const root = await makeProject();
  const absolute = join(root, 'app/routes');
  const found = await scanRoutes(absolute, '', { root: join(root, 'elsewhere') });
  expect(found.map((entry) => entry.filePath)).toEqual(['index.tsx']);
});

test('CEM detection scans the PROJECT tree’s node_modules, not the cwd’s', async () => {
  const root = await makeProject();
  const state = createOpenPluginState({});
  state.viteRoot = root;
  expect(projectRoot(state)).toEqual(root);

  let scanned: string | undefined;
  await scanCemClassificationsInto(state, (nodeModulesDir) => {
    scanned = nodeModulesDir;
    return Promise.resolve({ classifications: [], skipped: [] });
  });

  expect(scanned).toEqual(join(root, 'node_modules'));
  expect(scanned).not.toEqual(join(process.cwd(), 'node_modules'));
});

test('foreign-tag discovery reads the PROJECT tree’s routesDir, not the cwd’s', async () => {
  const root = await makeProject();
  const state = createOpenPluginState({});
  state.viteRoot = root;

  let routesDir: string | undefined;
  const scan = (options: { routesDir: string }): Promise<ForeignTagScanResult> => {
    routesDir = options.routesDir;
    return Promise.resolve({ foreignTags: [], unreadable: [] });
  };
  await scanForeignTagsInto(state, [], join(root, 'app/islands'), [], scan as never);

  expect(routesDir).toEqual(join(root, 'app/routes'));
  expect(routesDir).not.toEqual(join(process.cwd(), 'app/routes'));
});

test('dev watcher registers the PROJECT tree’s routes/islands dirs, not the cwd’s', async () => {
  const root = await makeProject();
  const state = createOpenPluginState({ routesDir: 'app/routes', islandsDir: 'app/islands' });
  state.viteRoot = root;

  const added: string[] = [];
  const hook = createConfigureServerHook(state);
  await hook.configureServer!({
    config: { root },
    watcher: {
      add: (path: string) => added.push(path),
      on: () => {},
      off: () => {},
    },
    hot: { send: () => {} },
    httpServer: null,
  } as unknown as ViteDevServer);

  // Both registrations land on the project tree. A cwd-relative spelling
  // registered trees the app does not own, so route/island edits never
  // produced an event and the dev server never reloaded.
  expect(added).toEqual([
    realPathKey(join(root, 'app/routes')),
    realPathKey(join(root, 'app/islands')),
  ]);
  expect(added).not.toEqual([
    realPathKey(join(process.cwd(), 'app/routes')),
    realPathKey(join(process.cwd(), 'app/islands')),
  ]);
});

test('package-island identity resolution anchors at the project root, not process.cwd()', async () => {
  const root = await makeProject();
  const moduleFile = join(root, 'components/card.tsx');
  await mkdir(join(root, 'components'), { recursive: true });
  await writeFile(
    moduleFile,
    `export const openElement = defineIslandConfig({ tag: 'fixture-card', root: 'shadow' });\n` +
      `export function FixtureCard() { return <div>fixture</div>; }\n` +
      `export default FixtureCard;\n`,
  );
  expect(process.cwd()).not.toEqual(root);
  await expect(access(join(process.cwd(), 'components/card.tsx'))).rejects.toMatchObject({
    code: 'ENOENT',
  });

  const declarations = [
    {
      tagName: 'fixture-card',
      modulePath: './components/card.tsx',
      source: 'package' as const,
      hydrate: 'load' as const,
      exportName: 'FixtureCard',
    },
  ];
  const manifests = [
    {
      schemaVersion: '1.0.0',
      packageName: 'fixture-package',
      version: '0.0.0',
      declarations: [
        {
          tagName: 'fixture-card',
          className: 'FixtureCard',
          openElement: { module: './components/card.tsx', hydrate: 'load' },
        },
      ],
    },
  ];
  const attached = attachPackageIslandHostIdentities(
    declarations as never,
    manifests as never,
    root,
  );
  expect(readGeneratedElementHost(attached[0])).toBeDefined();

  // A package with separate targets must select the source behind import.
  const dependency = join(root, 'node_modules/fixture-package');
  await mkdir(dependency, { recursive: true });
  await writeFile(
    join(dependency, 'package.json'),
    JSON.stringify({
      type: 'module',
      name: 'fixture-package',
      exports: { './card': { require: './unavailable.cjs', import: './card.tsx' } },
    }),
  );
  await copyFile(moduleFile, join(dependency, 'card.tsx'));
  const conditional = attachPackageIslandHostIdentities(
    [{ ...declarations[0]!, modulePath: 'fixture-package/card' }] as never,
    manifests as never,
    root,
  );
  expect(readGeneratedElementHost(conditional[0])).toEqual(readGeneratedElementHost(attached[0]));

  // No resolved root supplied: no filesystem resolution is attempted — the
  // manifest-published identity stays the only carrier, never a cwd guess.
  const unanchored = attachPackageIslandHostIdentities(declarations as never, manifests as never);
  expect(readGeneratedElementHost(unanchored[0])).toBeUndefined();
});

test('a package island has ONE generated-host resolver: the manifest fact owns, source is the fallback (V3-M3)', async () => {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'oe-package-island-host-')).then(async (dir) => {
      created.push(dir);
      await mkdir(join(dir, 'components'), { recursive: true });
      // A class-owned module: the source compile can only answer
      // `lane-declined`, so it must never overwrite a published fact.
      await writeFile(join(dir, 'components/card.tsx'), 'export default class Card {}\n');
      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'fixture-package' }));
      return dir;
    }),
  );
  const manifest = (openElement: Record<string, unknown>) => ({
    schemaVersion: '1.0.0',
    packageName: 'fixture-package',
    version: '0.0.0',
    declarations: [{ tagName: 'fixture-card', className: 'FixtureCard', openElement }],
  });

  // Precedence 1: the manifest-published compiler return value owns the
  // identity even though the resolved source compiles to a different verdict.
  const published = buildPackageIslandDecls([
    manifest({
      module: './components/card.tsx',
      hydrate: 'load',
      root: 'shadow',
      ssrHostExport: 'FixtureCard__ssrHost',
    }) as never,
  ]);
  expect(readGeneratedElementHost(published[0])).toEqual({
    kind: 'producer',
    component: 'FixtureCard',
    ssrHostExport: 'FixtureCard__ssrHost',
  });
  const attached = attachPackageIslandHostIdentities(
    published,
    [
      manifest({
        module: './components/card.tsx',
        hydrate: 'load',
        root: 'shadow',
        ssrHostExport: 'FixtureCard__ssrHost',
      }) as never,
    ],
    root,
  );
  expect(readGeneratedElementHost(attached[0])).toEqual({
    kind: 'producer',
    component: 'FixtureCard',
    ssrHostExport: 'FixtureCard__ssrHost',
  });

  // Precedence 2: with no published fact the SAME resolver reads the module
  // source (the workspace/source-package fallback), here the class-lane
  // verdict — one function, one precedence, never two owners.
  const unpublished = buildPackageIslandDecls([
    manifest({ module: './components/card.tsx', hydrate: 'load', root: 'shadow' }) as never,
  ]);
  expect(readGeneratedElementHost(unpublished[0])).toBeUndefined();
  const fallback = attachPackageIslandHostIdentities(
    unpublished,
    [manifest({ module: './components/card.tsx', hydrate: 'load', root: 'shadow' }) as never],
    root,
  );
  expect(readGeneratedElementHost(fallback[0])?.kind).toEqual('lane-declined');
});

import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../tests/lib/vitest-asserts.ts';
import { join } from 'node:path';
import {
  ROUTER_BIN_ENTRY,
  ROUTER_CLIENT_RUNTIME_ENTRIES,
  synthesizedPackedManifest,
  VITE_ALIAS_SPEC,
  VP_TOOLCHAIN,
  vpPackConfigFile,
  vpPackEntries,
} from './vp-pack-entries.ts';
import {
  publishGlobToRegExp,
  rootStagingPackageJsonFor,
  stagingPackageJsonFor,
} from './vp-pack-manifests.ts';
import {
  assembleVpPackageTree,
  prepareSharedVpStagingWorkspace,
  prepareVpStagingFiles,
  selectVpStagedPackage,
} from './vp-pack-tree.ts';
import { ELEMENT_EXPORTS, lockFixture, pkg } from './vp-pack-test-helpers.ts';

test('Element keeps the internal runtime probe in the pack without a package export', () => {
  const element = pkg('@openelement/element', ELEMENT_EXPORTS);
  expect(vpPackEntries(element)).toEqual([
    'src/index.ts',
    'src/vite.ts',
    'src/internal/compiled/runtime/observability.ts',
  ]);
  expect(Object.keys(synthesizedPackedManifest(element).exports as object)).toEqual([
    '.',
    './vite',
  ]);
});

test('vpPackEntries appends the router client-runtime entries and the bin dispatcher exactly once each', () => {
  const routerExports: Record<string, string> = {
    '.': './src/index.ts',
    './vite': './src/vite/index.ts',
  };
  const entries = vpPackEntries(pkg('@openelement/router', routerExports, 'packages/router'));
  expect(entries.slice(0, 2)).toEqual(['src/index.ts', 'src/vite/index.ts']);
  // The client-runtime modules first, then the `openelement` bin dispatcher: a
  // bin target is not an exports subpath, so the pack carries it as an
  // explicit entry (tools/release/npm-manifest.ts declares the same path).
  expect(entries.slice(2)).toEqual([...ROUTER_CLIENT_RUNTIME_ENTRIES, ROUTER_BIN_ENTRY]);
  expect(new Set(entries).size).toEqual(entries.length);
});

test('vpPackEntries rejects non-src targets and missing root entry', () => {
  assertThrowsIncludes(
    () => vpPackEntries(pkg('@openelement/element', { '.': './lib/index.ts' })),
    Error,
    'not a src/*.ts module',
  );
  assertThrowsIncludes(
    () => vpPackEntries(pkg('@openelement/element', { './html': './src/html.ts' })),
    Error,
    'must define the "." entry',
  );
});

test('asset export targets ship verbatim: no compile entry, default-only export shape', () => {
  const ui = pkg('@openelement/ui', {
    '.': './src/index.ts',
    './instance-state': './src/instance-state.ts',
    './theme.css': './src/theme.css',
  });
  // The CSS target is not a compile entry — it ships through the staged-tree
  // copy (assembleVpPackageTree), like every publish-scoped non-module file.
  expect(vpPackEntries(ui)).toEqual(['src/index.ts', 'src/instance-state.ts']);
  const manifest = synthesizedPackedManifest(ui) as {
    exports: Record<string, Record<string, string>>;
  };
  // Verbatim asset: no types, no module shapes — one default condition.
  expect(manifest.exports['./theme.css']).toEqual({ default: './src/theme.css' });
  expect(manifest.exports['./instance-state']).toEqual({
    types: './src/instance-state.d.ts',
    import: './src/instance-state.js',
    default: './src/instance-state.js',
  });
  // Assets must live under src/ — anything else fails closed.
  assertThrowsIncludes(
    () =>
      synthesizedPackedManifest(
        pkg('@openelement/ui', { '.': './src/index.ts', './x.css': './assets/x.css' }),
      ),
    Error,
    'must live under src/',
  );
});

test('vpPackConfigFile pins the verified recipe', () => {
  const file = vpPackConfigFile(['src/index.ts']);
  expect(file).toContain("dts: { generator: 'oxc' }");
  expect(file).toContain('treeshake: false');
  expect(file).toContain('unbundle: true');
  expect(file).toContain('fixedExtension: false');
  expect(file).toContain('neverBundle');
  expect(file).toContain('"src/index.ts"');
});

test('synthesizedPackedManifest preserves the published exports shape', () => {
  const manifest = synthesizedPackedManifest(
    pkg('@openelement/element', {
      '.': './src/index.ts',
      './tokens.js': './src/tokens.ts',
    }),
  ) as {
    name: string;
    version: string;
    type: string;
    main: string;
    types: string;
    exports: Record<string, Record<string, string>>;
  };
  expect(manifest.name).toEqual('@openelement/element');
  expect(manifest.version).toEqual('1.0.0-test');
  expect(manifest.type).toEqual('module');
  expect(manifest.main).toEqual('./src/index.js');
  expect(manifest.types).toEqual('./src/index.d.ts');
  expect(manifest.exports['.']).toEqual({
    types: './src/index.d.ts',
    import: './src/index.js',
    default: './src/index.js',
  });
  expect(manifest.exports['./tokens.js']).toEqual({
    types: './src/tokens.d.ts',
    import: './src/tokens.js',
    default: './src/tokens.js',
  });
});

test('stagingPackageJsonFor declares self-name and pins the toolchain', () => {
  const staged = stagingPackageJsonFor(pkg('@openelement/element', ELEMENT_EXPORTS), {
    typescript: '6.0.3',
    '@preact/signals-core': '^1.12.1',
  }) as {
    dependencies: Record<string, string>;
    peerDependencies: Record<string, string> | undefined;
    devDependencies: Record<string, string>;
  };
  expect(staged.dependencies['@openelement/element']).toEqual('1.0.0-test');
  expect(staged.dependencies['typescript']).toEqual('6.0.3');
  // Peers are not staged: they never resolve in the shared install, and the
  // published manifest applies them in the coordinator's post-processing.
  expect(staged.peerDependencies).toEqual(undefined);
  expect(staged.devDependencies).toEqual({
    vite: VITE_ALIAS_SPEC,
    'vite-plus': VP_TOOLCHAIN.vitePlus,
  });
});

test('rootStagingPackageJsonFor unions member dependencies', () => {
  const members = [
    pkg('@openelement/element', ELEMENT_EXPORTS),
    pkg('@openelement/router', { '.': './src/index.ts' }, 'packages/router'),
  ];
  const dependencyMap = new Map<string, Record<string, string>>([
    ['@openelement/element', { typescript: '6.0.3' }],
    ['@openelement/router', { hono: '^4.12', typescript: '6.0.3' }],
  ]);
  const root = rootStagingPackageJsonFor(members, dependencyMap) as {
    private: boolean;
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  };
  expect(root.private).toBeTruthy();
  expect(root.dependencies).toEqual({ typescript: '6.0.3', hono: '^4.12' });
  expect(root.devDependencies.vite).toEqual(VITE_ALIAS_SPEC);
});

test('publishGlobToRegExp matches the publish dialect used by the manifests', () => {
  const srcAll = publishGlobToRegExp('src/**');
  expect(srcAll.test('src/index.ts')).toBeTruthy();
  expect(srcAll.test('src/internal/protocol/errors.ts')).toBeTruthy();
  expect(!srcAll.test('srcx/index.ts')).toBeTruthy();

  const nestedTests = publishGlobToRegExp('src/**/__tests__/**');
  expect(nestedTests.test('src/internal/__tests__/a.ts')).toBeTruthy();
  expect(nestedTests.test('src/__tests__/a.ts')).toBeTruthy();

  const bare = publishGlobToRegExp('templates');
  expect(bare.test('templates')).toBeTruthy();
  expect(bare.test('templates/app/x.ts.tmpl')).toBeTruthy();
  expect(!bare.test('src/templates.ts')).toBeTruthy();

  const singleSegment = publishGlobToRegExp('src/*.ts');
  expect(singleSegment.test('src/index.ts')).toBeTruthy();
  expect(!singleSegment.test('src/internal/index.ts')).toBeTruthy();
});

test('assembleVpPackageTree maps dist to src, copies scoped payload, fails on unreachable modules', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vp-pack-assemble-'));
  try {
    const staged = join(root, 'staged');
    const dist = join(staged, 'dist');
    const out = join(root, 'package');
    mkdirSync(join(dist, 'internal'), { recursive: true });
    writeFileSync(join(dist, 'index.js'), 'export {};\n');
    writeFileSync(join(dist, 'index.d.ts'), 'export declare const x: number;\n');
    writeFileSync(join(dist, 'internal', 'helper.js'), 'export {};\n');
    mkdirSync(join(staged, 'src'), { recursive: true });
    mkdirSync(join(staged, 'src', 'internal'), { recursive: true });
    writeFileSync(join(staged, 'src', 'index.ts'), 'export const x = 1;\n');
    writeFileSync(join(staged, 'src', 'internal', 'helper.ts'), 'export const y = 2;\n');
    mkdirSync(join(staged, 'src', 'unreachable'), { recursive: true });
    writeFileSync(join(staged, 'src', 'unreachable', 'orphan.ts'), 'export const z = 3;\n');
    // An ambient declaration (#1558's ./css-modules pattern): payload by
    // design — nothing imports it, so the dist graph carries no stem for it.
    writeFileSync(join(staged, 'src', 'css-modules.d.ts'), 'declare module "*.css";\n');
    writeFileSync(join(staged, 'README.md'), 'readme\n');
    writeFileSync(join(staged, 'src', 'tokens.css'), ':root {}\n');
    writeFileSync(join(staged, 'vite.config.ts'), 'export default {};\n');

    assembleVpPackageTree({
      pkg: pkg('@openelement/demo', ELEMENT_EXPORTS),
      stagedPackDir: staged,
      distDir: dist,
      outDir: out,
      manifest: synthesizedPackedManifest(pkg('@openelement/demo', ELEMENT_EXPORTS)),
      notIgnored: new Set([
        'src/index.ts',
        'src/internal/helper.ts',
        'src/tokens.css',
        'src/css-modules.d.ts',
        'README.md',
      ]),
      publishInclude: ['src/**', 'README.md'],
      publishExclude: [],
    });

    expect(
      new Set(
        readdirSync(out, { withFileTypes: true })
          .map((entry) => entry.name)
          .sort(),
      ),
    ).toEqual(new Set(['package.json', 'src', 'README.md']));
    expect(statSync(join(out, 'src', 'index.js')).isFile()).toBeTruthy();
    expect(statSync(join(out, 'src', 'index.d.ts')).isFile()).toBeTruthy();
    expect(statSync(join(out, 'src', 'internal', 'helper.js')).isFile()).toBeTruthy();
    expect(statSync(join(out, 'src', 'tokens.css')).isFile()).toBeTruthy();
    // The ambient declaration ships verbatim, without a dist stem.
    expect(statSync(join(out, 'src', 'css-modules.d.ts')).isFile()).toBeTruthy();
    // The synthesized vite.config.ts never ships.
    let leaked = false;
    try {
      statSync(join(out, 'vite.config.ts'));
      leaked = true;
    } catch {
      /* expected absent */
    }
    expect(leaked).toEqual(false);

    // An orphan source module (no dist emission at all) fails closed.
    const failRoot = await mkdtemp(join(tmpdir(), 'vp-pack-assemble-fail-'));
    try {
      const failDist = join(failRoot, 'staged', 'dist');
      mkdirSync(failDist, { recursive: true });
      writeFileSync(join(failDist, 'index.js'), 'export {};\n');
      const failStaged = join(failRoot, 'staged');
      mkdirSync(join(failStaged, 'src', 'unreachable'), { recursive: true });
      writeFileSync(join(failStaged, 'src', 'unreachable', 'orphan.ts'), 'export const z = 3;\n');
      assertThrowsIncludes(
        () =>
          assembleVpPackageTree({
            pkg: pkg('@openelement/demo', ELEMENT_EXPORTS),
            stagedPackDir: failStaged,
            distDir: failDist,
            outDir: join(failRoot, 'out'),
            manifest: {},
            notIgnored: new Set(['src/unreachable/orphan.ts']),
            publishInclude: ['src/**'],
            publishExclude: [],
          }),
        Error,
        'cannot reach it',
      );
    } finally {
      await rm(failRoot, { recursive: true });
    }
  } finally {
    await rm(root, { recursive: true });
  }
});

test('prepareVpStagingFiles stages manifests and config without network', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vp-pack-prepare-'));
  try {
    const baseTsConfig = join(root, 'tsconfig.base.json');
    writeFileSync(
      baseTsConfig,
      JSON.stringify({
        compilerOptions: {
          target: 'ES2023',
          module: 'ESNext',
          strict: true,
          noEmit: true,
        },
      }),
    );
    const pkgDir = join(root, 'packages', 'element');
    const depDir = join(root, 'packages', 'router');
    mkdirSync(pkgDir, { recursive: true });
    mkdirSync(depDir, { recursive: true });
    writeFileSync(
      join(depDir, 'tsconfig.json'),
      JSON.stringify({
        extends: '../../tsconfig.base.json',
        compilerOptions: { declaration: true, isolatedDeclarations: true },
        include: ['src'],
      }),
    );
    const element = pkg('@openelement/element', ELEMENT_EXPORTS, pkgDir);
    const router = pkg('@openelement/router', { '.': './src/index.ts' }, depDir);
    mkdirSync(join(pkgDir, 'src'), { recursive: true });
    writeFileSync(join(pkgDir, 'src', 'index.ts'), 'export {};\n');

    const staged = await prepareVpStagingFiles({
      pkg: router,
      members: [element, router],
      dependencyMap: new Map<string, Record<string, string>>([
        ['@openelement/element', { typescript: '6.0.3' }],
        ['@openelement/router', {}],
      ]),
      lock: lockFixture({ typescript: '6.0.3' }, ['@openelement/element', '@openelement/router']),
    });
    try {
      expect(staged.packDir).toEqual(join(staged.stagingRoot, 'router'));
      // Root manifest unions member deps and pins the toolchain.
      const rootManifest = JSON.parse(
        readFileSync(join(staged.stagingRoot, 'package.json'), 'utf8'),
      ) as {
        dependencies: Record<string, string>;
        devDependencies: Record<string, string>;
      };
      expect(rootManifest.dependencies).toEqual({ typescript: '6.0.3' });
      expect(rootManifest.devDependencies['vite-plus']).toEqual(VP_TOOLCHAIN.vitePlus);
      // Each member carries a staging manifest with its self-name.
      const memberManifest = JSON.parse(
        readFileSync(join(staged.stagingRoot, 'element', 'package.json'), 'utf8'),
      ) as { dependencies: Record<string, string> };
      expect(memberManifest.dependencies['@openelement/element']).toEqual('1.0.0-test');
      // Pack config lands in the pack dir, and extended tsconfig.json is flattened cleanly.
      expect(statSync(join(staged.packDir, 'vite.config.ts')).isFile()).toBeTruthy();
      const stagedTsConfig = JSON.parse(
        readFileSync(join(staged.packDir, 'tsconfig.json'), 'utf8'),
      ) as {
        extends?: string;
        compilerOptions: Record<string, unknown>;
        include: string[];
      };
      expect(stagedTsConfig.extends).toBeUndefined();
      expect(stagedTsConfig.compilerOptions).toEqual({
        target: 'ES2023',
        module: 'ESNext',
        strict: true,
        noEmit: true,
        declaration: true,
        isolatedDeclarations: true,
      });
      expect(stagedTsConfig.include).toEqual(['src']);
      // The member copy must not drag package.json along.
      expect(readFileSync(join(staged.stagingRoot, 'element', 'src', 'index.ts'), 'utf8')).toEqual(
        'export {};\n',
      );
    } finally {
      await staged.cleanup();
    }
    // Cleanup removes the whole staging root.
    let gone = false;
    try {
      statSync(staged.stagingRoot);
    } catch {
      gone = true;
    }
    expect(gone, 'cleanup must remove the staging root').toBeTruthy();
  } finally {
    await rm(root, { recursive: true });
  }
});

test('prepareSharedVpStagingWorkspace reuses one staging root across multiple selected packages', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vp-pack-shared-'));
  try {
    const elementDir = join(root, 'element');
    const routerDir = join(root, 'router');
    mkdirSync(join(elementDir, 'src'), { recursive: true });
    mkdirSync(join(routerDir, 'src'), { recursive: true });
    writeFileSync(join(elementDir, 'src', 'index.ts'), 'export const e = 1;\n');
    writeFileSync(join(routerDir, 'src', 'index.ts'), 'export const r = 1;\n');
    const element = pkg('@openelement/element', ELEMENT_EXPORTS, elementDir);
    const router = pkg('@openelement/router', { '.': './src/index.ts' }, routerDir);

    const shared = await prepareSharedVpStagingWorkspace({
      members: [element, router],
      dependencyMap: new Map<string, Record<string, string>>([
        ['@openelement/element', { typescript: '6.0.3' }],
        ['@openelement/router', {}],
      ]),
      lock: lockFixture({ typescript: '6.0.3' }, ['@openelement/element', '@openelement/router']),
    });
    try {
      const first = selectVpStagedPackage(shared, element);
      expect(first.stagingRoot).toBe(shared.stagingRoot);
      expect(first.packDir).toBe(join(shared.stagingRoot, 'element'));
      expect(statSync(join(first.packDir, 'vite.config.ts')).isFile()).toBe(true);
      await first.cleanup();
      expect(statSync(shared.stagingRoot).isDirectory()).toBe(true);

      const second = selectVpStagedPackage(shared, router);
      expect(second.stagingRoot).toBe(shared.stagingRoot);
      expect(second.packDir).toBe(join(shared.stagingRoot, 'router'));
      expect(statSync(join(second.packDir, 'vite.config.ts')).isFile()).toBe(true);
    } finally {
      await shared.cleanup();
    }
    expect(() => statSync(shared.stagingRoot)).toThrow();
  } finally {
    await rm(root, { recursive: true });
  }
});

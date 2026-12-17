import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { assertRejectsIncludes, assertThrowsIncludes } from '../../tests/lib/vitest-asserts.ts';
import type { PackageInfo } from './package-graph.ts';
import {
  createPromiseCache,
  ROUTER_BIN_ENTRY,
  ROUTER_CLIENT_RUNTIME_ENTRIES,
  barePackageName,
  buildVpPackageDist,
  synthesizedPackedManifest,
  vpPackEntries,
} from './vp-pack.ts';
import { assembleVpPackageTree, publishGlobToRegExp } from './vp-pack.ts';

const ELEMENT_EXPORTS: Record<string, string> = {
  '.': './src/index.ts',
  './vite': './src/vite.ts',
};

function pkg(name: string, exportsField: unknown, dir = 'packages/element'): PackageInfo {
  return {
    name,
    version: '1.0.0-test',
    dir,
    deps: [],
    exports: exportsField,
    importKeys: new Set(),
    importValues: {},
  };
}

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
    './manifest': './src/manifest.ts',
    './theme.css': './src/theme.css',
  });
  expect(vpPackEntries(ui)).toEqual(['src/index.ts', 'src/manifest.ts']);
  const manifest = synthesizedPackedManifest(ui) as {
    exports: Record<string, Record<string, string>>;
  };
  expect(manifest.exports['./theme.css']).toEqual({ default: './src/theme.css' });
  expect(manifest.exports['./manifest']).toEqual({
    types: './src/manifest.d.ts',
    import: './src/manifest.js',
    default: './src/manifest.js',
  });
  assertThrowsIncludes(
    () =>
      synthesizedPackedManifest(
        pkg('@openelement/ui', { '.': './src/index.ts', './x.css': './assets/x.css' }),
      ),
    Error,
    'must live under src/',
  );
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

test('barePackageName extracts scoped and unscoped package roots', () => {
  expect(barePackageName('@openelement/element/jsx-runtime')).toBe('@openelement/element');
  expect(barePackageName('@openelement/protocol')).toBe('@openelement/protocol');
  expect(barePackageName('hono/http-exception')).toBe('hono');
  expect(barePackageName('vite')).toBe('vite');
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
    const sourceDir = join(root, 'source');
    const dist = join(root, 'dist');
    const out = join(root, 'package');
    mkdirSync(join(dist, 'internal'), { recursive: true });
    writeFileSync(join(dist, 'index.js'), 'export {};\n');
    writeFileSync(join(dist, 'index.d.ts'), 'export declare const x: number;\n');
    writeFileSync(join(dist, 'internal', 'helper.js'), 'export {};\n');
    mkdirSync(join(sourceDir, 'src', 'internal'), { recursive: true });
    writeFileSync(join(sourceDir, 'src', 'index.ts'), 'export const x: number = 1;\n');
    writeFileSync(join(sourceDir, 'src', 'internal', 'helper.ts'), 'export const y: number = 2;\n');
    mkdirSync(join(sourceDir, 'src', 'unreachable'), { recursive: true });
    writeFileSync(
      join(sourceDir, 'src', 'unreachable', 'orphan.ts'),
      'export const z: number = 3;\n',
    );
    writeFileSync(join(sourceDir, 'src', 'css-modules.d.ts'), 'declare module "*.css";\n');
    writeFileSync(join(sourceDir, 'README.md'), 'readme\n');
    writeFileSync(join(sourceDir, 'src', 'tokens.css'), ':root {}\n');
    writeFileSync(join(sourceDir, 'vite.config.ts'), 'export default {};\n');
    writeFileSync(join(sourceDir, 'tsconfig.json'), '{}\n');

    assembleVpPackageTree({
      pkg: pkg('@openelement/demo', ELEMENT_EXPORTS, sourceDir),
      sourceDir,
      distDir: dist,
      outDir: out,
      manifest: synthesizedPackedManifest(pkg('@openelement/demo', ELEMENT_EXPORTS, sourceDir)),
      notIgnored: new Set([
        'src/index.ts',
        'src/internal/helper.ts',
        'src/tokens.css',
        'src/css-modules.d.ts',
        'README.md',
        'vite.config.ts',
        'tsconfig.json',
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
    expect(statSync(join(out, 'src', 'css-modules.d.ts')).isFile()).toBeTruthy();
    expect(() => statSync(join(out, 'vite.config.ts'))).toThrow();
    expect(() => statSync(join(out, 'tsconfig.json'))).toThrow();

    const failRoot = await mkdtemp(join(tmpdir(), 'vp-pack-assemble-fail-'));
    try {
      const failDist = join(failRoot, 'dist');
      mkdirSync(failDist, { recursive: true });
      writeFileSync(join(failDist, 'index.js'), 'export {};\n');
      const failSource = join(failRoot, 'source');
      mkdirSync(join(failSource, 'src', 'unreachable'), { recursive: true });
      writeFileSync(
        join(failSource, 'src', 'unreachable', 'orphan.ts'),
        'export const z: number = 3;\n',
      );
      assertThrowsIncludes(
        () =>
          assembleVpPackageTree({
            pkg: pkg('@openelement/demo', ELEMENT_EXPORTS, failSource),
            sourceDir: failSource,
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

function writeSyntheticPackageFixture(root: string, indexSource: string): PackageInfo {
  const pkgDir = join(root, 'pkg');
  mkdirSync(join(pkgDir, 'src'), { recursive: true });
  writeFileSync(
    join(pkgDir, 'package.json'),
    JSON.stringify({
      name: '@openelement/demo',
      version: '1.0.0-test',
      type: 'module',
    }),
  );
  writeFileSync(
    join(pkgDir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        target: 'ES2023',
        module: 'ESNext',
        moduleResolution: 'bundler',
        strict: true,
        declaration: true,
        isolatedDeclarations: true,
      },
      include: ['src'],
    }),
  );
  writeFileSync(join(pkgDir, 'src', 'index.ts'), indexSource);
  return pkg('@openelement/demo', { '.': './src/index.ts' }, pkgDir);
}

test('buildVpPackageDist emits unbundled JS + Oxc .d.ts in-process and keeps declared externals untouched', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vp-pack-inproc-ok-'));
  try {
    const demo = writeSyntheticPackageFixture(
      root,
      [
        "import { sep } from 'node:path';",
        "import { helper } from '@openelement/protocol';",
        "import { peerFn } from 'vite';",
        "import { selfSub } from '@openelement/demo/sub';",
        'export function greet(name: string): string {',
        '  return `${name}${sep}${String(helper)}${String(peerFn)}${String(selfSub)}`;',
        '}',
        '',
      ].join('\n'),
    );
    const outDir = join(root, 'dist');
    const result = await buildVpPackageDist({
      pkg: demo,
      outDir,
      dependencies: { '@openelement/protocol': '1.0.0-test' },
      peerDependencies: { vite: '^8.0.0' },
    });

    for (const expected of [
      'node:path',
      '@openelement/protocol',
      'vite',
      '@openelement/demo/sub',
    ]) {
      expect(result.externalImports.has(expected)).toBe(true);
    }
    for (const recorded of result.externalImports) {
      expect(
        recorded.startsWith('node:') ||
          ['@openelement/protocol', 'vite', '@openelement/demo/sub'].includes(recorded),
      ).toBe(true);
    }
    const js = readFileSync(join(outDir, 'index.js'), 'utf8');
    const dts = readFileSync(join(outDir, 'index.d.ts'), 'utf8');
    expect(js).toContain('from "node:path"');
    expect(js).toContain('from "@openelement/protocol"');
    expect(js).toContain('from "vite"');
    expect(js).toContain('from "@openelement/demo/sub"');
    expect(js).not.toContain('..');
    expect(dts).toContain('export declare function greet(name: string): string;');
  } finally {
    await rm(root, { recursive: true });
  }
});

test('buildVpPackageDist fails closed on undeclared bare specifiers even when present in monorepo node_modules', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vp-pack-inproc-undeclared-'));
  try {
    const demo = writeSyntheticPackageFixture(
      root,
      "import { expect } from 'vitest';\nexport const leak: unknown = expect;\n",
    );
    await assertRejectsIncludes(
      () =>
        buildVpPackageDist({
          pkg: demo,
          outDir: join(root, 'dist'),
          dependencies: {},
          peerDependencies: {},
        }),
      Error,
      "could not allow undeclared external specifier 'vitest'",
    );
  } finally {
    await rm(root, { recursive: true });
  }
});

test('buildVpPackageDist fails closed when an exported declaration violates isolatedDeclarations', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vp-pack-inproc-iso-'));
  try {
    const demo = writeSyntheticPackageFixture(
      root,
      'function internalValue() { return 42; }\nexport const missingAnnotation = internalValue();\n',
    );
    await assertRejectsIncludes(
      () =>
        buildVpPackageDist({
          pkg: demo,
          outDir: join(root, 'dist'),
        }),
      Error,
      'TS9010',
    );
  } finally {
    await rm(root, { recursive: true });
  }
});

test('promise cache: concurrent and repeated callers share one successful attempt', async () => {
  let calls = 0;
  const load = createPromiseCache(() => {
    calls += 1;
    return Promise.resolve('pack');
  });
  expect(await load()).toBe('pack');
  expect(await load()).toBe('pack');
  expect(load()).toBe(load());
  expect(calls).toBe(1);
});

test('promise cache: a rejected attempt is dropped and the next caller retries', async () => {
  let calls = 0;
  const load = createPromiseCache(() => {
    calls += 1;
    return calls === 1
      ? Promise.reject(new Error('transient import failure'))
      : Promise.resolve('pack');
  });
  await expect(load()).rejects.toThrow('transient import failure');
  // The failure was reported once; the retry performs a NEW attempt.
  expect(await load()).toBe('pack');
  expect(await load()).toBe('pack');
  expect(calls).toBe(2);
});

test('promise cache: concurrent callers of a failing attempt all observe it, then retry', async () => {
  let calls = 0;
  const load = createPromiseCache(() => {
    calls += 1;
    return calls === 1 ? Promise.reject(new Error('first attempt fails')) : Promise.resolve(calls);
  });
  const first = load();
  const second = load();
  expect(second).toBe(first);
  await expect(first).rejects.toThrow('first attempt fails');
  expect(await load()).toBe(2);
  expect(calls).toBe(2);
});

/**
 * Staging install and pack run: dev-dependency install contract, toolchain-CLI assertion, the lockfile exact-version pins, and the runVpPack stdin/budget/run behaviour.
 */
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import ts from 'typescript';
import { expect, test } from 'vitest';
import { assertRejectsIncludes, assertThrowsIncludes } from '../../tests/lib/vitest-asserts.ts';
import { join } from 'node:path';
import { createServer } from 'node:http';
import {
  stagedDependencyName,
  rootStagingPackageJsonFor,
  stagingPackageJsonFor,
} from './vp-pack-manifests.ts';
import { VP_TOOLCHAIN } from './vp-pack-entries.ts';
import { prepareVpStagingFiles, VpStagedWorkspace } from './vp-pack-tree.ts';
import {
  assertStagedDependencyVersions,
  VP_STAGING_INSTALL_ARGS,
  VP_PACK_TIMEOUT_MS,
  assertVpStagingCli,
  runVpPack,
  vpStagingCliPath,
} from './vp-pack.ts';
import { runWithOutput } from './process.ts';
import { ELEMENT_EXPORTS, lockFixture, pkg } from './vp-pack-test-helpers.ts';

// ─── S-C1.4 toolchain recovery: the staging install must state its own env ──

test('the staging install includes dev dependencies regardless of the caller environment', () => {
  // RED before the fix: npm derives `omit=dev` from an ambient
  // NODE_ENV=production, and the staging toolchain (vite-plus + the aliased
  // vite-plus core) lives in devDependencies by design — so the install
  // succeeded while silently skipping the toolchain, and the failure surfaced
  // later as an ENOENT spawn of <staging>/node_modules/.bin/vp.
  expect(VP_STAGING_INSTALL_ARGS).toContain('--include=dev');
  // The rest of the recipe is unchanged: lifecycle scripts stay off, the peer
  // check stays relaxed for the vite alias, and nothing becomes online-only.
  expect(VP_STAGING_INSTALL_ARGS).toContain('--ignore-scripts');
  expect(VP_STAGING_INSTALL_ARGS).toContain('--legacy-peer-deps');
  expect(VP_STAGING_INSTALL_ARGS).not.toContain('--omit=dev');
});

test('a staging root without the toolchain CLI fails fast with an actionable error', async () => {
  const stagingRoot = await mkdtemp(join(tmpdir(), 'vp-staging-guard-'));
  try {
    // RED before the fix: this condition reached the pack assembler as a bare
    // spawn ENOENT with no explanation of the staging root or the cause.
    const error = assertThrowsIncludes(
      () => assertVpStagingCli(stagingRoot, 'npm install (exit 0)'),
      Error,
    );
    expect(error.message).toContain('staging toolchain CLI');
    expect(error.message).toContain(stagingRoot);
    expect(error.message).toContain('include dev dependencies');

    // GREEN: an installed CLI (file or link) satisfies the guard.
    const binDir = join(stagingRoot, 'node_modules', '.bin');
    mkdirSync(binDir, { recursive: true });
    writeFileSync(join(binDir, 'vp'), '#!/bin/sh\nexit 0\n', 'utf8');
    expect(() => assertVpStagingCli(stagingRoot)).not.toThrow();
    expect(vpStagingCliPath(stagingRoot)).toEqual(join(binDir, 'vp'));
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }
});

// ─── The vp pack shield: closed stdin and a hard budget ─────────────────────

/** A staged workspace whose `vp` is a fake script, rooted in a temp dir. */
async function fakeStagedWorkspace(script: string): Promise<VpStagedWorkspace> {
  const stagingRoot = await mkdtemp(join(tmpdir(), 'vp-pack-shield-'));
  const binDir = join(stagingRoot, 'node_modules', '.bin');
  mkdirSync(binDir, { recursive: true });
  const vp = join(binDir, 'vp');
  writeFileSync(vp, `#!/bin/sh\n${script}\n`, 'utf8');
  chmodSync(vp, 0o755);
  return {
    stagingRoot,
    packDir: stagingRoot,
    distDir: join(stagingRoot, 'dist'),
    lock: { lockedVersions: new Map(), workspaceNames: new Set() },
    cleanup: async () => {},
  };
}

// The fakes are POSIX shell scripts; the tools project runs on the ubuntu lane.
const posixOnly = test.skipIf(process.platform === 'win32');

posixOnly('runVpPack closes stdin: the pack tool cannot block on a stream', async () => {
  // `read` returns EOF immediately on the null device and blocks on an
  // inherited pipe; the shield's budget turns that block into the failure
  // below instead of a hung test.
  const staged = await fakeStagedWorkspace(
    'if read -r line; then echo "stdin had data"; exit 3; fi\necho "stdin closed"',
  );
  try {
    const output = await runVpPack(staged, 5_000);
    expect(output).toContain('stdin closed');
    expect(output).not.toContain('stdin had data');
  } finally {
    await rm(staged.stagingRoot, { recursive: true, force: true });
  }
});

posixOnly('runVpPack enforces its budget instead of waiting forever', async () => {
  const staged = await fakeStagedWorkspace('exec sleep 30');
  const startedAt = Date.now();
  try {
    const error = await assertRejectsIncludes(() => runVpPack(staged, 400), Error);
    const elapsed = Date.now() - startedAt;
    expect(elapsed, `took ${elapsed}ms`).toBeLessThan(5_000);
    expect(error.message).toContain('exceeded its 400 ms budget');
    expect(error.message).toContain(staged.packDir);
  } finally {
    await rm(staged.stagingRoot, { recursive: true, force: true });
  }
});

test('runVpPack has a finite default budget', () => {
  expect(Number.isFinite(VP_PACK_TIMEOUT_MS)).toBeTruthy();
  expect(VP_PACK_TIMEOUT_MS).toBeGreaterThan(0);
});

// ── #1715: the vp staging install uses committed lockfile pins ─────────────

test('stagedDependencyName resolves alias specs to the registry package name', () => {
  expect(stagedDependencyName('marked', '^15.0.0')).toBe('marked');
  expect(stagedDependencyName('alias', 'npm:@scope/real@^1.2.3')).toBe('@scope/real');
});

test('staged workspace exports resolve source types without adding runtime conditions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vp-pack-types-'));
  try {
    const elementDir = join(root, 'element');
    const scopeDir = join(root, 'node_modules', '@openelement');
    mkdirSync(join(elementDir, 'src'), { recursive: true });
    mkdirSync(scopeDir, { recursive: true });
    const jsxRuntime = join(elementDir, 'src', 'jsx-runtime.ts');
    writeFileSync(jsxRuntime, 'export declare namespace JSX {}');
    const manifest = stagingPackageJsonFor(
      pkg('@openelement/element', {
        '.': './src/index.ts',
        './jsx-runtime': './src/jsx-runtime.ts',
        './theme.css': './src/theme.css',
      }),
      {},
    );
    writeFileSync(join(elementDir, 'package.json'), JSON.stringify(manifest));
    symlinkSync(elementDir, join(scopeDir, 'element'), 'junction');

    const resolution = ts.resolveModuleName(
      '@openelement/element/jsx-runtime',
      join(root, 'ui', 'src', 'open-button.tsx'),
      { moduleResolution: ts.ModuleResolutionKind.Bundler },
      ts.sys,
    );
    expect(resolution.resolvedModule?.resolvedFileName).toBe(ts.sys.realpath?.(jsxRuntime));
    expect(manifest.exports).toEqual({
      '.': { types: './src/index.ts' },
      './jsx-runtime': { types: './src/jsx-runtime.ts' },
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('staging manifests are written with the lockfile exact versions only', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vp-pack-lock-'));
  try {
    const pkgDir = join(root, 'element');
    mkdirSync(pkgDir, { recursive: true });
    const element = pkg('@openelement/element', ELEMENT_EXPORTS, pkgDir);
    const routerDir = join(root, 'router');
    mkdirSync(routerDir, { recursive: true });
    const router = pkg('@openelement/router', { '.': './src/index.ts' }, routerDir);
    mkdirSync(join(pkgDir, 'src'), { recursive: true });
    writeFileSync(join(pkgDir, 'src', 'index.ts'), 'export {};\n');
    const lock = lockFixture({ marked: '15.0.12', '@scope/real': '1.2.3' }, [
      '@openelement/element',
      '@openelement/router',
    ]);
    const dependencyMap = new Map<string, Record<string, string>>([
      ['@openelement/element', { marked: '^15.0.0', alias: 'npm:@scope/real@^1.2.3' }],
      ['@openelement/router', {}],
    ]);
    const staged = await prepareVpStagingFiles({
      pkg: router,
      members: [element, router],
      dependencyMap,
      lock,
    });
    try {
      const rootManifest = JSON.parse(
        readFileSync(join(staged.stagingRoot, 'package.json'), 'utf8'),
      ) as { dependencies: Record<string, string> };
      expect(rootManifest.dependencies).toEqual({
        marked: '15.0.12',
        alias: 'npm:@scope/real@1.2.3',
      });
      const memberManifest = JSON.parse(
        readFileSync(join(staged.stagingRoot, 'element', 'package.json'), 'utf8'),
      ) as { dependencies: Record<string, string> };
      expect(memberManifest.dependencies['marked']).toEqual('15.0.12');
      expect(memberManifest.dependencies['alias']).toEqual('npm:@scope/real@1.2.3');
      // A workspace member keeps its in-tree version, not a lock pin.
      expect(memberManifest.dependencies['@openelement/element']).toEqual('1.0.0-test');
    } finally {
      await staged.cleanup();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a staging dependency without a committed lock resolution fails closed', () => {
  const lock = lockFixture({}, ['@openelement/router']);
  expect(() =>
    rootStagingPackageJsonFor(
      [pkg('@openelement/router', { '.': './src/index.ts' })],
      new Map([['@openelement/router', { unocss: '^66.10.0' }]]),
      lock,
    ),
  ).toThrow(/unocss has no committed pnpm-lock\.yaml resolution/);
});

test('the toolchain-aliased vite entry is never pinned against the registry lock', () => {
  const lock = lockFixture({ vite: '8.1.6', marked: '15.0.12' }, ['@openelement/router']);
  const root = rootStagingPackageJsonFor(
    [pkg('@openelement/router', { '.': './src/index.ts' })],
    new Map([['@openelement/router', { vite: '^8.1.6', marked: '^15.0.0' }]]),
    lock,
  ) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
  // The derived range stays untouched: `devDependencies.vite` owns the name
  // through the toolchain alias, so an exact registry pin would collide with it
  // and npm would install the aliased core instead (version 1.0.0).
  expect(root.dependencies.vite).toBe('^8.1.6');
  expect(root.dependencies.marked).toBe('15.0.12');
  expect(root.devDependencies.vite).toContain('@voidzero-dev/vite-plus-core');

  const member = stagingPackageJsonFor(
    pkg('@openelement/router', { '.': './src/index.ts' }),
    { vite: '^8.1.6' },
    lock,
  ) as { dependencies: Record<string, string> };
  expect(member.dependencies.vite).toBe('^8.1.6');
});

test('assertStagedDependencyVersions skips the toolchain-aliased vite install', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vp-pack-alias-'));
  try {
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'staging', private: true, dependencies: { vite: '^8.1.6' } }),
    );
    mkdirSync(join(root, 'node_modules', 'vite'), { recursive: true });
    writeFileSync(
      join(root, 'node_modules', 'vite', 'package.json'),
      JSON.stringify({ name: 'vite', version: '1.0.0' }),
    );
    // The installed 1.0.0 is the aliased vp core, not a floating registry vite.
    expect(() =>
      assertStagedDependencyVersions(root, lockFixture({ vite: '8.1.6' })),
    ).not.toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('assertStagedDependencyVersions verifies the installed lockfile pin', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vp-pack-verify-'));
  try {
    const lock = lockFixture({ marked: '15.0.12', '@scope/real': '1.2.3' });
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({
        name: 'staging',
        private: true,
        dependencies: { marked: '15.0.12', alias: 'npm:@scope/real@1.2.3' },
      }),
    );
    mkdirSync(join(root, 'node_modules', 'marked'), { recursive: true });
    writeFileSync(
      join(root, 'node_modules', 'marked', 'package.json'),
      JSON.stringify({ name: 'marked', version: '15.0.12' }),
    );
    mkdirSync(join(root, 'node_modules', 'alias'), { recursive: true });
    writeFileSync(
      join(root, 'node_modules', 'alias', 'package.json'),
      JSON.stringify({ name: '@scope/real', version: '1.2.3' }),
    );
    expect(() => assertStagedDependencyVersions(root, lock)).not.toThrow();

    // A floating install (15.0.13) is the non-hermetic case this prevents.
    writeFileSync(
      join(root, 'node_modules', 'marked', 'package.json'),
      JSON.stringify({ name: 'marked', version: '15.0.13' }),
    );
    expect(() => assertStagedDependencyVersions(root, lock)).toThrow(
      /installed "15\.0\.13" but pnpm-lock\.yaml pins "15\.0\.12"/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/**
 * #1715 offline reproduction: a local registry publishes the broken upstream
 * shape (`@tailwindcss/vite`/`tailwindcss` 4.3.5 exist, `@tailwindcss/oxide`
 * 4.3.5 does not). Note that this is npm's resolution behaviour, not a claim
 * about the public semver ranges: the same caret manifest floats into ETARGET,
 * while the lock-pinned staging manifest resolves the published 4.3.3 graph.
 */
posixOnly(
  'staging without lockfile pins floats into the #1715 ETARGET; pinned staging resolves',
  async () => {
    const packument = (
      name: string,
      versions: Array<{ version: string; dependencies?: Record<string, string> }>,
      latest: string,
    ): unknown => ({
      name,
      'dist-tags': { latest },
      versions: Object.fromEntries(
        versions.map(({ version, dependencies = {} }) => [
          version,
          {
            name,
            version,
            dependencies,
            dist: {
              tarball: `http://127.0.0.1:${
                (server.address() as { port?: number } | null)?.port ?? 0
              }/${name}-${version}.tgz`,
              integrity:
                'sha512-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
            },
          },
        ]),
      ),
    });
    const server = createServer((request, response) => {
      const name = decodeURIComponent((request.url ?? '/').slice(1));
      const body = packuments[name];
      response.writeHead(body === undefined ? 404 : 200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body ?? { error: 'not found' }));
    });
    const packuments: Record<string, unknown> = {
      '@tailwindcss/vite': packument(
        '@tailwindcss/vite',
        [
          { version: '4.3.3', dependencies: { tailwindcss: '4.3.3' } },
          { version: '4.3.5', dependencies: { tailwindcss: '4.3.5' } },
        ],
        '4.3.5',
      ),
      tailwindcss: packument(
        'tailwindcss',
        [
          { version: '4.3.3', dependencies: { '@tailwindcss/oxide': '4.3.3' } },
          { version: '4.3.5', dependencies: { '@tailwindcss/oxide': '4.3.5' } },
        ],
        '4.3.5',
      ),
      '@tailwindcss/oxide': packument('@tailwindcss/oxide', [{ version: '4.3.3' }], '4.3.3'),
      'vite-plus': packument(
        'vite-plus',
        [{ version: VP_TOOLCHAIN.vitePlus }],
        VP_TOOLCHAIN.vitePlus,
      ),
      '@voidzero-dev/vite-plus-core': packument(
        '@voidzero-dev/vite-plus-core',
        [{ version: VP_TOOLCHAIN.vitePlusCore }],
        VP_TOOLCHAIN.vitePlusCore,
      ),
    };
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const registry = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const root = await mkdtemp(join(tmpdir(), 'vp-pack-registry-'));
    const members = [
      pkg('@openelement/element', ELEMENT_EXPORTS, join(root, 'element')),
      pkg('@openelement/router', { '.': './src/index.ts' }, join(root, 'router')),
    ];
    const dependencyMap = new Map<string, Record<string, string>>([
      ['@openelement/element', { '@tailwindcss/vite': '^4.3.3' }],
      ['@openelement/router', {}],
    ]);
    const runNpmLockOnly = (manifest: Record<string, unknown>, dir: string) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'package.json'), JSON.stringify(manifest));
      writeFileSync(join(dir, '.npmrc'), '');
      return runWithOutput(
        'npm',
        ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'],
        {
          cwd: dir,
          env: {
            ...process.env,
            npm_config_registry: registry,
            npm_config_cache: join(dir, '.npm-cache'),
            npm_config_userconfig: join(dir, '.npmrc'),
          },
        },
      );
    };
    try {
      const floating = await runNpmLockOnly(
        rootStagingPackageJsonFor(members, dependencyMap),
        join(root, 'floating'),
      );
      expect(
        floating.success,
        `floating staging install must fail:\n${floating.stdout}\n${floating.stderr}`,
      ).toBe(false);
      expect(`${floating.stdout}\n${floating.stderr}`).toMatch(
        /ETARGET|No matching version found for @tailwindcss\/oxide@4\.3\.5/,
      );

      const pinned = await runNpmLockOnly(
        rootStagingPackageJsonFor(
          members,
          dependencyMap,
          lockFixture({ '@tailwindcss/vite': '4.3.3' }, [
            '@openelement/element',
            '@openelement/router',
          ]),
        ),
        join(root, 'pinned'),
      );
      expect(pinned.success, `pinned staging install must pass:\n${pinned.stderr}`).toBe(true);
      const lock = JSON.parse(readFileSync(join(root, 'pinned', 'package-lock.json'), 'utf8')) as {
        packages?: Record<string, { version?: string }>;
      };
      expect(lock.packages?.['node_modules/@tailwindcss/oxide']?.version).toBe('4.3.3');
      expect(lock.packages?.['node_modules/@tailwindcss/vite']?.version).toBe('4.3.3');
    } finally {
      await rm(root, { recursive: true, force: true });
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
  30_000,
);

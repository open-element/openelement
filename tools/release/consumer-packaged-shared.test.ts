import { createHash } from 'node:crypto';
import {
  assertPackedInstall,
  assertPackedTarballsFresh,
  consumerPnpmOverridesYaml,
  packedFileSpecs,
  resolvePackedAppTarballs,
} from './consumer-packaged-tarballs.ts';
import {
  assertConsumerDoesNotResolveIntoRepository,
  assertRouterPeersAbsent,
} from './consumer-packaged-process.ts';
import { DECLARATION_LEAK_PATTERN, declarationTypeEdges } from './consumer-packaged-graphs.ts';
import { parse } from 'yaml';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { expect, test } from 'vitest';

const repoRoot = resolve(import.meta.dirname!, '../..');

/** HEAD's committer time in epoch ms — the same source freshness reads. */
function headCommitMs(): number {
  const seconds = execFileSync('git', ['-C', repoRoot, 'log', '-1', '--format=%ct', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  return Number(seconds) * 1000;
}

test('declarationTypeEdges follows type-bearing edges and skips side-effect-only imports', () => {
  const edges = declarationTypeEdges(
    'import "@lit-labs/ssr/lib/install-global-dom-shim.js";\n' +
      'import { render } from "@lit-labs/ssr";\n' +
      'import type { Config } from "./config.js";\n' +
      'export {thing} from "./thing.js";\n' +
      'export * from "./star.js";\n' +
      'export declare const x: number;\n',
  );
  expect(edges.sort()).toEqual(['./config.js', './star.js', './thing.js', '@lit-labs/ssr']);
});

test('declaration leak pattern catches real router/cli tooling edges', () => {
  for (const specifier of [
    '@openelement/router/cli',
    '@openelement/router/cli/build',
    'router/cli.js',
    'router/cli/build.js',
    './internal/router/cli.js',
    '../src/router/src/vite/plugin.js',
    'router/vite/plugin.js',
    'compiler/index.js',
    'vite',
    'node:fs',
    'workspace:router',
  ]) {
    expect(DECLARATION_LEAK_PATTERN.test(specifier), `expected leak: ${specifier}`).toBeTruthy();
  }
});

test('declaration leak pattern ignores lookalike module names', () => {
  for (const specifier of [
    // The 1.0.0-alpha.1 SPA-mode edge that tripped the unanchored pattern:
    // "router/cli" is a substring of "router/client-router".
    './internal/router/client-router.js',
    './internal/router/client-router.d.ts',
    'router/client.js',
    './internal/router/clients/index.js',
  ]) {
    expect(DECLARATION_LEAK_PATTERN.test(specifier), `unexpected leak: ${specifier}`).toBeFalsy();
  }
});

test('consumerPnpmOverridesYaml emits literal file specs', () => {
  const tarball = { name: '@openelement/router', path: "/tmp/owner's packs/router.tgz" };
  expect(parse(consumerPnpmOverridesYaml([tarball]))).toEqual({
    overrides: { '@openelement/router': 'file:' + tarball.path },
  });
});

test('packed dependency isolation checks physical paths in both discovery modes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'packed-consumer-path-'));
  const nodeModules = join(dir, 'node_modules');
  const scope = join(nodeModules, '@openelement');
  const selected = { requiredPackages: ['@openelement/selected'] };
  try {
    await mkdir(join(scope, 'selected'), { recursive: true });
    await expect(
      assertConsumerDoesNotResolveIntoRepository(nodeModules, 'Consumer', selected),
    ).resolves.toBeUndefined();
    await expect(
      assertConsumerDoesNotResolveIntoRepository(nodeModules, 'Consumer'),
    ).resolves.toBeUndefined();

    await rm(join(scope, 'selected'), { recursive: true });
    await expect(
      assertConsumerDoesNotResolveIntoRepository(nodeModules, 'Consumer', selected),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    await symlink(join(repoRoot, 'packages', 'element'), join(scope, 'selected'), 'junction');
    await expect(
      assertConsumerDoesNotResolveIntoRepository(nodeModules, 'Consumer', selected),
    ).rejects.toThrow('Consumer resolved a dependency into the repository');
    await expect(
      assertConsumerDoesNotResolveIntoRepository(nodeModules, 'Consumer'),
    ).rejects.toThrow('Consumer resolved a dependency into the repository');
    const repositoryRoot = join(dir, 'checkout-alias');
    await symlink(repoRoot, repositoryRoot, 'junction');
    try {
      await expect(
        assertConsumerDoesNotResolveIntoRepository(nodeModules, 'Consumer', {
          ...selected,
          repositoryRoot,
        }),
      ).rejects.toThrow('Consumer resolved a dependency into the repository');
    } finally {
      await rm(repositoryRoot);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a consumer resolves only its requested fresh archives by manifest name and version', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'packed-freshness-fresh-'));
  try {
    const pkg = join(dir, 'library');
    await mkdir(pkg);
    const name = '@openelement/element';
    await writeFile(join(pkg, 'package.json'), JSON.stringify({ name, version: '0.0.0' }));
    const tarball = join(pkg, 'openelement-element-0.0.0.tgz');
    const writtenAt = new Date(headCommitMs() + 60_000);
    await expect(resolvePackedAppTarballs([name], dir)).rejects.toThrow(
      'Missing packed release artifact',
    );
    await writeFile(tarball, 'packed bytes');
    await utimes(tarball, writtenAt, writtenAt);
    const selected = await resolvePackedAppTarballs([name], dir);
    expect(packedFileSpecs(selected)).toEqual({ [name]: `file:${tarball}` });
    await expect(resolvePackedAppTarballs(undefined, dir)).rejects.toThrow(
      'missing from workspace graph',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('assertPackedTarballsFresh fails closed on a tarball older than HEAD and names it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'packed-freshness-stale-'));
  try {
    const tarball = join(dir, 'openelement-element-0.0.0.tgz');
    const writtenAt = new Date(headCommitMs() - 60 * 60_000);
    await writeFile(tarball, 'pre-freeze bytes');
    await utimes(tarball, writtenAt, writtenAt);
    const error = await assertPackedTarballsFresh([tarball]).then(
      () => undefined,
      (cause: unknown) => cause,
    );
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toContain('Stale packed release artifact');
    expect(message).toContain(tarball);
    expect(message).toContain(writtenAt.toISOString());
    expect(message).toContain('pack:dry-run');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('site installs reject a same-version registry substitute and a second nested copy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-site-lock-'));
  try {
    const name = '@openelement/oros';
    const version = '0.1.3';
    const path = join(dir, 'candidate.tgz');
    const entry = 'node_modules/' + name;
    const candidate = [{ name, version, path }];
    await mkdir(join(dir, entry), { recursive: true });
    await writeFile(join(dir, entry, 'package.json'), JSON.stringify({ name, version }));
    await writeFile(path, 'candidate');
    const record = {
      version,
      integrity: 'sha512-' + createHash('sha512').update('candidate').digest('base64'),
    };
    const lock = (packages: object) =>
      writeFile(join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages }));
    await lock({ [entry]: record });
    await assertPackedInstall(dir, candidate);
    await lock({ [entry]: { ...record, integrity: 'sha512-other' } });
    await expect(assertPackedInstall(dir, candidate)).rejects.toThrow(/one exact candidate copy/);
    await lock({ [entry]: record, ['node_modules/other/' + entry]: record });
    await expect(assertPackedInstall(dir, candidate)).rejects.toThrow(/one exact candidate copy/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a packed Router cannot borrow optional peers from an ancestor or its own nested install', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-peer-'));
  const app = join(root, 'app');
  const router = join(app, 'node_modules/@openelement/router');
  const peer = '@openelement/hidden-peer';
  try {
    await mkdir(router, { recursive: true });
    await writeFile(join(app, 'package.json'), '{}');
    await writeFile(join(router, 'package.json'), '{}');
    assertRouterPeersAbsent(app, [peer]);
    for (const base of [root, app, router]) {
      const dep = join(base, 'node_modules', peer);
      await mkdir(dep, { recursive: true });
      await writeFile(
        join(dep, 'package.json'),
        JSON.stringify({ name: peer, exports: { './only': './only.js' } }),
      );
      expect(() => assertRouterPeersAbsent(app, [peer])).toThrow(/hidden-peer/);
      await rm(dep, { recursive: true });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

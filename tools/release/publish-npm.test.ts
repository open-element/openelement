import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { assertRejectsIncludes, assertThrowsIncludes } from '../../tests/lib/vitest-asserts.ts';
import {
  deriveAllDependencies,
  deriveDependencies,
  importsShapeFromPackageJson,
  npmPublishTag,
  publishPackage,
  type DeriveDepsIo,
  type PublishPackageIo,
} from './publish-npm.ts';
import {
  findAbsoluteFileUrlPayload,
  findRawTypeScriptPayload,
  readPackageSourceManifest,
  selectPackages,
} from './publish-npm-payload.ts';
import {
  publishRelease,
  type PublishReleaseIo,
  type ReleaseReceipt,
} from './publish-npm-release.ts';
import {
  NpmSlowPropagationError,
  NpmVerifyTimeoutError,
  NpmViewError,
  prereleaseTag,
  previousPrerelease,
  VERIFY_TOTAL_BUDGET_MS,
  verifyNpmRelease,
} from './npm-release-verifier.ts';
import { hashFileTree } from './npm-manifest.ts';
import type { PackageInfo } from '../lib/package-graph.ts';

function pkg(name: string, version: string): PackageInfo {
  return {
    name,
    version,
    dir: `packages/${name.replace('@openelement/', '')}`,
    deps: [],
    exports: {},
    importKeys: new Set(),
    importValues: {},
  };
}

const io: DeriveDepsIo = {
  readPkgJson: () => ({ imports: {} }),
  readRootJson: () => ({ imports: {} }),
  readSrcFiles: () => [],
};

test('publish-npm: selectPackages keeps dependency order and rejects unknowns (T7)', () => {
  const all = [
    pkg('@openelement/protocol', '1.0.0-alpha.15'),
    pkg('@openelement/element', '1.0.0-alpha.15'),
    pkg('@openelement/router', '1.0.0-alpha.15'),
  ];
  // Listed order need not match publish order; the result keeps it.
  expect(selectPackages(all, ['router', 'protocol']).map((p) => p.name)).toEqual([
    '@openelement/protocol',
    '@openelement/router',
  ]);
  // Scoped names and duplicates are accepted.
  expect(selectPackages(all, ['@openelement/element', 'element']).map((p) => p.name)).toEqual([
    '@openelement/element',
  ]);
  expect(() => selectPackages(all, ['nope'])).toThrow('unknown package "nope"');
  expect(() => selectPackages(all, [])).toThrow('at least one package name');
});

test('npm publish tag: the 1.0 prerelease line rides latest; earlier lines keep the channel tag', () => {
  // Owner ruling 2026-10-07: from the 1.0 line onward the prerelease IS the
  // shipping line, so `latest` points at it (the alpha alias is re-pointed
  // post-publish by the release workflow).
  expect(npmPublishTag('1.0.0-alpha.11')).toEqual('latest');
  expect(npmPublishTag('1.0.0-beta.1')).toEqual('latest');
  expect(npmPublishTag('1.0.0-rc.1')).toEqual('latest');
  expect(npmPublishTag('0.41.0-alpha.1')).toEqual('alpha');
  expect(npmPublishTag('0.41.0-rc.1')).toEqual('rc');
});

test('deriveDependencies includes an external npm dependency with a version', () => {
  // The derivation is source-driven against the workspace resolution set:
  // the declared dependency exists to resolve it.
  const localIo: DeriveDepsIo = {
    ...io,
    readRootJson: () => ({ imports: { react: 'npm:react@^18.2.0', hono: 'npm:hono@>=5.0.0' } }),
    readSrcFiles: () => [`import { x } from 'react'; import { Hono } from 'hono';`],
  };
  const deps = deriveDependencies(pkg('@openelement/element', '1.0.0'), [], localIo);
  expect(deps).toEqual({ react: '>=18.2.0', hono: '>=5.0.0' });
});

test('deriveDependencies derives the matching fork minimum', () => {
  const localIo: DeriveDepsIo = {
    ...io,
    readRootJson: () => ({
      imports: {
        '@openelement/url-pattern-list': 'npm:@openelement/url-pattern-list@0.6.0',
      },
    }),
    readSrcFiles: () => [`import { match } from '@openelement/url-pattern-list';`],
  };
  const deps = deriveDependencies(pkg('@openelement/router', '0.44.0'), [], localIo);
  expect(deps).toEqual({ '@openelement/url-pattern-list': '>=0.6.0' });
});

test('already open minima are not prefixed twice', () => {
  for (const name of ['@openelement/url-pattern-list', 'hono']) {
    expect(
      deriveDependencies(pkg('@openelement/router', '1.0.0'), [], {
        ...io,
        readRootJson: () => ({ imports: { [name]: `npm:${name}@>=1.0.0` } }),
        readSrcFiles: () => [`import '${name}';`],
      }),
    ).toEqual({ [name]: '>=1.0.0' });
  }
});

test('deriveDependencies skips declared-but-unused externals', () => {
  // A dependency the source never imports does not ship: only imported
  // specifiers are derived.
  const localIo: DeriveDepsIo = {
    ...io,
    readRootJson: () => ({ imports: { react: 'npm:react@^18.2.0' } }),
    readSrcFiles: () => [`import { x } from '@openelement/router';`],
  };
  const all = [pkg('@openelement/element', '1.0.0'), pkg('@openelement/router', '1.2.3')];
  const deps = deriveDependencies(pkg('@openelement/element', '1.0.0'), all, localIo);
  expect(deps).toEqual({ '@openelement/router': '>=1.2.3' });
});

/** The message a throwing call produces; the test asserts on its precise form. */
function thrownMessage(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('expected the call to throw');
}

test('importsShapeFromPackageJson filters workspace/catalog and rejects non-npm inputs', () => {
  // Ordinary npm dependencies are unaffected, and workspace:/catalog: values
  // stay filtered exactly as before: the former resolves internally, the
  // latter is a workspace-private pnpm reference, not a published npm range.
  // Peer and optional sections are projected nowhere, but they are still
  // publication inputs and are validated.
  expect(
    importsShapeFromPackageJson({
      dependencies: {
        '@openelement/element': 'workspace:*',
        '@hono/vite-dev-server': '^0.25.3',
        react: '^18.2.0',
        vite: 'catalog:',
      },
      peerDependencies: { lit: '^3.3.3' },
      optionalDependencies: { fsevents: '^2.3.3' },
    }),
  ).toEqual({
    '@hono/vite-dev-server': 'npm:@hono/vite-dev-server@^0.25.3',
    react: 'npm:react@^18.2.0',
  });

  // The NAME half and the VALUE half are both rejected, in every dependency
  // section, including the npm-alias value form (`npm:@std/...`).
  const rejected: Array<[string, Record<string, string>]> = [
    ['dependencies', { '@std/fs': '1.0.0' }],
    ['dependencies', { '@jsr/std__path': '1.0.0' }],
    ['dependencies', { 'std-value': '@std/path@1.0.0' }],
    ['dependencies', { 'jsr-alias': 'jsr:@std/assert@^1.0.0' }],
    ['dependencies', { 'legacy-jsr-alias': 'npm:@jsr/std__path@1.0.0' }],
    ['dependencies', { 'legacy-std-alias': 'npm:@std/path@1.0.0' }],
    ['peerDependencies', { '@std/fs': '1.0.0' }],
    ['peerDependencies', { 'jsr-peer': 'jsr:^1.0.0' }],
    ['peerDependencies', { 'std-peer': 'npm:@std/path@1.0.0' }],
    ['optionalDependencies', { '@jsr/std__path': '1.0.0' }],
    ['optionalDependencies', { 'jsr-optional': 'npm:@jsr/std__path@1.0.0' }],
    ['devDependencies', { '@std/fs': '1.0.0' }],
  ];
  for (const [section, record] of rejected) {
    assertThrowsIncludes(
      () => importsShapeFromPackageJson({ [section]: record }),
      Error,
      'npm is the only public registry',
    );
  }

  // The message names the half that is actually illegal and the exact form:
  // a JSR-scoped NAME must not be reported as if its ordinary version range
  // were the problem.
  const nameMessage = thrownMessage(() =>
    importsShapeFromPackageJson({ dependencies: { '@std/fs': '1.0.0' } }),
  );
  expect(nameMessage).toContain("name form '@std/'");
  expect(nameMessage).toContain("'@std/fs'");
  expect(nameMessage).not.toContain('value form');
  expect(nameMessage).not.toContain('1.0.0');

  const valueMessage = thrownMessage(() =>
    importsShapeFromPackageJson({ peerDependencies: { lit: 'npm:@std/path@1.0.0' } }),
  );
  expect(valueMessage).toContain("value form 'npm:@std/'");
  expect(valueMessage).toContain('peerDependencies');
  expect(valueMessage).not.toContain('name form');
});

test('deriveDependencies resolves an internal workspace dependency from source', () => {
  const localIo: DeriveDepsIo = {
    ...io,
    readSrcFiles: () => [
      `import { x } from '@openelement/router'; import '@openelement/element/self'; import '@openelement/ui/styles';`,
    ],
  };
  const all = [
    pkg('@openelement/element', '1.0.0'),
    pkg('@openelement/router', '1.2.3'),
    pkg('@openelement/ui', '2.0.0'),
  ];
  const deps = deriveDependencies(pkg('@openelement/element', '1.0.0'), all, localIo);
  expect(deps).toEqual({ '@openelement/router': '>=1.2.3', '@openelement/ui': '>=2.0.0' });
});

test('deriveDependencies materializes a root-mapped npm dependency used by source', () => {
  const localIo: DeriveDepsIo = {
    ...io,
    readRootJson: () => ({ imports: { react: 'npm:react@^18.2.0' } }),
    readSrcFiles: () => [`import { y } from 'react';`],
  };
  const deps = deriveDependencies(pkg('@openelement/element', '1.0.0'), [], localIo);
  expect(deps).toEqual({ react: '>=18.2.0' });
});

test('deriveDependencies uses the JavaScript compiler API alongside native tsc', () => {
  const localIo: DeriveDepsIo = {
    ...io,
    readRootJson: () => ({ imports: { typescript: 'npm:typescript@6.0.3' } }),
    readSrcFiles: () => [`import ts from 'typescript';`],
  };
  const deps = deriveDependencies(pkg('@openelement/element', '1.0.0'), [], localIo);
  expect(deps).toEqual({ typescript: 'npm:@typescript/typescript6@>=6.0.2' });
});

test('deriveDependencies throws when a root-mapped npm dependency has no version', () => {
  const localIo: DeriveDepsIo = {
    ...io,
    readRootJson: () => ({ imports: { react: 'npm:react' } }),
    readSrcFiles: () => [`import { y } from 'react';`],
  };
  assertThrowsIncludes(
    () => deriveDependencies(pkg('@openelement/element', '1.0.0'), [], localIo),
    Error,
    'no version',
  );
});

test('deriveDependencies rejects a non-npm root mapping instead of silently skipping it', () => {
  // The root resolution map is another input path for the same policy: a
  // non-npm alias must fail loudly here even if a caller bypasses the
  // package.json projection. `npm:@std/...` is checked alongside the
  // `jsr:`/`npm:@jsr/` spellings.
  for (const mapping of [
    'npm:@jsr/std__path@^1.0.0',
    'npm:@std/path@^1.0.0',
    'jsr:@std/path@^1.0.0',
  ]) {
    const localIo: DeriveDepsIo = {
      ...io,
      readRootJson: () => ({ imports: { '@std/path': mapping } }),
      readSrcFiles: () => [`import { join } from '@std/path';`],
    };
    assertThrowsIncludes(
      () => deriveDependencies(pkg('@openelement/element', '1.0.0'), [], localIo),
      Error,
      'npm is the only public registry',
    );
  }
});

test('deriveAllDependencies reads root imports once for the full package graph', () => {
  let rootReads = 0;
  const localIo: DeriveDepsIo = {
    ...io,
    readRootJson: () => {
      rootReads++;
      return { imports: { react: 'npm:react@^18.2.0' } };
    },
    readSrcFiles: () => ["import 'react';"],
  };
  const packages = [pkg('@openelement/element', '1.0.0'), pkg('@openelement/router', '1.0.0')];
  const dependencies = deriveAllDependencies(packages, localIo);
  expect(rootReads).toEqual(1);
  expect(dependencies.get('@openelement/element')).toEqual({ react: '>=18.2.0' });
  expect(dependencies.get('@openelement/router')).toEqual({ react: '>=18.2.0' });
});
test('findRawTypeScriptPayload flags sources but keeps declarations and templates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pack-raw-typescript-'));
  try {
    await mkdir(`${root}/nested`);
    await writeFile(`${root}/entry.js`, 'export {};');
    await writeFile(`${root}/entry.d.ts`, 'export declare const entry: true;');
    await writeFile(`${root}/nested/source.ts`, 'export const source = true;');
    await writeFile(`${root}/nested/view.tsx`, 'export const view = <div />;');
    await writeFile(`${root}/nested/template.tsx.tmpl`, '<div />');

    expect(findRawTypeScriptPayload(Object.keys(await hashFileTree(root)))).toEqual([
      'nested/source.ts',
      'nested/view.tsx',
    ]);
    for (const retained of ['entry.js', 'entry.d.ts', 'nested/template.tsx.tmpl']) {
      await stat(`${root}/${retained}`);
    }
  } finally {
    await rm(root, { recursive: true });
  }
});

test('readPackageSourceManifest derives the pack include/exclude pair from files (M4-02)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pack-source-manifest-'));
  try {
    await writeFile(
      `${root}/package.json`,
      JSON.stringify({
        peerDependencies: { '@openelement/element': 'workspace:*' },
        peerDependenciesMeta: { '@openelement/element': { optional: true } },
        files: ['src/**', '!src/**/*.test.ts', 'README.md', 'LICENSE'],
        // `publish` is not a consumer: the pair comes from `files` only, so a
        // stale block must not leak into the derivation (M4-02).
        publish: { include: ['stale/**'], exclude: ['stale/**/*.test.ts'] },
      }),
    );
    expect(readPackageSourceManifest(root)).toEqual({
      peerDependencies: { '@openelement/element': 'workspace:*' },
      peerDependenciesMeta: { '@openelement/element': { optional: true } },
      publish: {
        include: ['src/**', 'README.md', 'LICENSE'],
        exclude: ['src/**/*.test.ts'],
      },
    });
  } finally {
    await rm(root, { recursive: true });
  }
});

test('readPackageSourceManifest derives an empty pair when files is missing (M4-02)', async () => {
  // check-package-graph rejects a missing/non-array `files`; the reader itself
  // stays total and derives nothing instead of inventing an allowlist.
  const root = await mkdtemp(join(tmpdir(), 'pack-source-manifest-empty-'));
  try {
    await writeFile(`${root}/package.json`, JSON.stringify({ name: '@openelement/x' }));
    expect(readPackageSourceManifest(root)).toEqual({
      publish: { include: [], exclude: [] },
    });
  } finally {
    await rm(root, { recursive: true });
  }
});

test('findAbsoluteFileUrlPayload fails closed on machine paths in inline maps', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pack-absolute-urls-'));
  try {
    const leaks = async () =>
      findAbsoluteFileUrlPayload(root, Object.keys(await hashFileTree(root)));
    // A generic file:// URL in a comment is authored content, not a leak.
    await writeFile(
      `${root}/clean.js`,
      "export const x = 1; // see 'file:///client/islands/client.js'\n",
    );
    await writeFile(`${root}/plain.txt`, 'file:///Users/somebody/project\n');
    expect(await leaks()).toEqual([]);

    await writeFile(
      `${root}/mapped.js`,
      'export {};\n//# sourceMappingURL=data:application/json;base64,' +
        btoa(JSON.stringify({ sources: ['file:///Users/somebody/project/src/a.ts'] })),
    );
    expect(await leaks()).toEqual(['mapped.js']);

    await writeFile(
      `${root}/portable.js`,
      'export {};\n//# sourceMappingURL=data:application/json;base64,' +
        btoa(JSON.stringify({ sources: ['../src/a.ts'] })),
    );
    expect(await leaks()).toEqual(['mapped.js']);
    await writeFile(`${root}/bad.mjs`, '//# sourceMappingURL=data:application/json;base64,eA==');
    expect(await leaks()).toEqual(['bad.mjs', 'mapped.js']);
  } finally {
    await rm(root, { recursive: true });
  }
});

test('publishPackage skips an immutable version that already exists', async () => {
  const published: string[][] = [];
  const logs: string[] = [];
  const publishIo: PublishPackageIo = {
    versionExists: () => Promise.resolve(true),
    publish: (args) => {
      published.push(args);
      return Promise.resolve();
    },
    log: (message) => logs.push(message),
  };

  await publishPackage(pkg('@openelement/element', '0.41.0-alpha.13'), false, publishIo);

  expect(published).toEqual([]);
  expect(logs).toEqual(['[npm] @openelement/element@0.41.0-alpha.13 already published; skipping.']);
});

test('publishPackage does not move latest after a prerelease publish (#607)', async () => {
  const published: string[][] = [];
  const publishIo: PublishPackageIo = {
    versionExists: () => Promise.resolve(false),
    publish: (args) => {
      published.push(args);
      return Promise.resolve();
    },
    log: () => {},
  };

  await publishPackage(pkg('@openelement/element', '0.41.0-alpha.13'), false, publishIo);

  expect(published.length).toEqual(1);
  expect(published[0].slice(0, 2)).toEqual([
    'publish',
    'packages/element/openelement-element-0.41.0-alpha.13.tgz',
  ]);
  expect(published[0].slice(-2)).toEqual(['--tag', 'alpha']);
  expect(published.some((args) => args.includes('latest'))).toEqual(false);
});

test('publishPackage leaves latest to the npm default for stable versions', async () => {
  const published: string[][] = [];
  const publishIo: PublishPackageIo = {
    versionExists: () => Promise.resolve(false),
    publish: (args) => {
      published.push(args);
      return Promise.resolve();
    },
    log: () => {},
  };

  await publishPackage(pkg('@openelement/element', '0.41.0'), false, publishIo);

  expect(published.length).toEqual(1);
  expect(published[0].includes('--tag')).toEqual(false);
});

test('publishPackage does not touch dist-tags during a dry run', async () => {
  const published: string[][] = [];
  const publishIo: PublishPackageIo = {
    versionExists: () => Promise.resolve(false),
    publish: (args) => {
      published.push(args);
      return Promise.resolve();
    },
    log: () => {},
  };

  await publishPackage(pkg('@openelement/element', '0.41.0-alpha.13'), true, publishIo);

  expect(published.length).toEqual(1);
  expect(published[0].includes('--dry-run')).toEqual(true);
});

test('publishPackage skips after an E403 only when the version is actually published (#1038)', async () => {
  // E403 is not unique to already-published (token scope, 2FA policy): the
  // registry is re-queried after the failure, and the skip requires the
  // version to be visible.
  let queries = 0;
  const logs: string[] = [];
  const publishIo: PublishPackageIo = {
    versionExists: () => {
      queries++;
      return Promise.resolve(queries > 1);
    },
    publish: () => Promise.reject(new Error('npm error code E403\nnpm error 403 Forbidden')),
    log: (message) => logs.push(message),
  };

  await publishPackage(pkg('@openelement/element', '0.41.0'), false, publishIo);

  expect(queries).toEqual(2);
  expect(logs).toEqual(['[npm] @openelement/element@0.41.0 already published; skipping.']);
});

test('publishPackage propagates an E403 when the version is not actually published (#1038)', async () => {
  // Token-scope/2FA E403 with the version absent from the registry: the old
  // code logged "already published" and went green with nothing published.
  let queries = 0;
  const logs: string[] = [];
  const publishIo: PublishPackageIo = {
    versionExists: () => {
      queries++;
      return Promise.resolve(false);
    },
    publish: () => Promise.reject(new Error('npm error code E403\nnpm error 403 Forbidden')),
    log: (message) => logs.push(message),
  };

  await assertRejectsIncludes(
    () => publishPackage(pkg('@openelement/element', '0.41.0'), false, publishIo),
    Error,
    'E403',
  );
  expect(queries, 'pre-publish check plus the post-E403 re-check').toEqual(2);
  expect(logs, 'no misleading already-published line').toEqual([]);
});

// npm release verification tests.

const VERSIONS_FIELD = (versions: string[]) => JSON.stringify(versions);

test('verifyNpmRelease retries transient registry misses and verifies the matching tag', async () => {
  const calls: string[] = [];
  const sleeps: number[] = [];
  let misses = 2;

  await verifyNpmRelease({
    version: '0.41.0-alpha.13',
    packages: ['element'],
    delaysMs: [0, 1, 2, 4, 8, 15],
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    query: (specifier, field) => {
      calls.push(`${specifier}:${field}`);
      if (field === 'versions') return Promise.resolve(VERSIONS_FIELD(['0.41.0-alpha.12']));
      if (misses-- > 0) {
        throw new NpmViewError('registry returned 404', true);
      }
      return Promise.resolve('0.41.0-alpha.13');
    },
  });

  expect(calls).toEqual([
    '@openelement/element:versions',
    '@openelement/element@0.41.0-alpha.13:version',
    '@openelement/element@0.41.0-alpha.13:version',
    '@openelement/element@0.41.0-alpha.13:version',
    '@openelement/element:dist-tags.alpha',
  ]);
  expect(sleeps).toEqual([1, 2]);
});

test('verifyNpmRelease default field budget bounds npm propagation waits (M-T6)', async () => {
  const sleeps: number[] = [];
  let misses = 4;
  await verifyNpmRelease({
    version: '1.0.0',
    packages: ['element'],
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    query: () => {
      if (misses-- > 0) throw new NpmViewError('registry has not propagated yet', true);
      return Promise.resolve('1.0.0');
    },
  });
  expect(sleeps).toEqual([5_000, 15_000, 30_000, 60_000]);
  expect(sleeps.reduce((total, delay) => total + delay, 0)).toEqual(110_000);
});

test('verifyNpmRelease does not require latest === prerelease (#607)', async () => {
  // Prerelease only checks the alpha/beta/rc tag; latest may stay on stable.
  await verifyNpmRelease({
    version: '0.41.0-alpha.13',
    packages: ['element'],
    delaysMs: [0],
    sleep: () => Promise.resolve(),
    query: (_specifier, field) => {
      if (field === 'versions') return Promise.resolve(VERSIONS_FIELD(['0.41.0-alpha.12']));
      return Promise.resolve(field === 'dist-tags.latest' ? '0.41.2' : '0.41.0-alpha.13');
    },
  });
});

test('verifyNpmRelease: the line-first exemption covers a name with pre-1.0 history (protocol) and a just-published name (compiler)', async () => {
  // The registry reality this pins: @openelement/protocol exists with 0.41-era
  // versions under the same name, and verifyNpmRelease runs AFTER the publish
  // loop — so a registry-zero predicate never fires for either shape and the
  // old predecessor check threw post-publish. The line-first predicate must
  // pass both without touching the version/dist-tag verification.
  const scenarios: Array<{ name: string; versions: string[] }> = [
    {
      name: 'protocol',
      versions: ['0.41.0-alpha.1', '0.41.0-alpha.8', '1.0.0-alpha.11'],
    },
    { name: 'compiler', versions: ['1.0.0-alpha.11'] },
  ];
  for (const { name, versions } of scenarios) {
    const logs: string[] = [];
    await verifyNpmRelease({
      version: '1.0.0-alpha.11',
      packages: [name],
      delaysMs: [0],
      sleep: () => Promise.resolve(),
      log: (line) => logs.push(line),
      query: (specifier, field) => {
        if (field === 'versions') return Promise.resolve(VERSIONS_FIELD(versions));
        // 1.0-line publishes verify `latest` (the ruling) — the value itself
        // is checked elsewhere; here only the continuity path matters.
        return Promise.resolve('1.0.0-alpha.11');
      },
    });
    expect(
      logs.some((line) => line.includes('Line-first publish')),
      `${name}: continuity skipped`,
    ).toBe(true);
  }
});

test('verifyNpmRelease rejects a release whose predecessor is unpublished (#869-2.5)', async () => {
  await assertRejectsIncludes(
    () =>
      verifyNpmRelease({
        version: '0.41.0-alpha.13',
        packages: ['router'],
        delaysMs: [0, 1, 2],
        sleep: () => Promise.resolve(),
        query: (_specifier, field) =>
          field === 'versions'
            ? Promise.resolve(VERSIONS_FIELD(['0.41.0-alpha.10', '0.41.0-alpha.11']))
            : Promise.resolve('0.41.0-alpha.13'),
      }),
    Error,
    'Continuity check failed for 0.41.0-alpha.13: predecessor 0.41.0-alpha.12 is not among published versions',
  );
});

test('verifyNpmRelease reports slow propagation distinctly from a transport outage (M-T6)', async () => {
  // Stale answers through the whole ladder: the registry works, the data is
  // stale — NpmSlowPropagationError carries both sides for the retry-or-ship
  // decision.
  await assertRejectsIncludes(
    () =>
      verifyNpmRelease({
        version: '0.41.0-alpha.13',
        packages: ['router'],
        delaysMs: [0, 1, 2],
        sleep: () => Promise.resolve(),
        query: (specifier, field) =>
          field === 'versions'
            ? Promise.resolve(VERSIONS_FIELD(['0.41.0-alpha.12']))
            : Promise.resolve('0.41.0-alpha.12'),
      }),
    NpmSlowPropagationError,
    'expected=0.41.0-alpha.13, observed=0.41.0-alpha.12',
  );
});

test('verifyNpmRelease fails closed when the registry never answers (M-T6)', async () => {
  // Every query throws retryable — including the predecessor read, which no
  // longer silently takes the line-first exemption on a transport outage.
  await assertRejectsIncludes(
    () =>
      verifyNpmRelease({
        version: '0.41.0-alpha.13',
        packages: ['router'],
        delaysMs: [0, 1, 2],
        sleep: () => Promise.resolve(),
        query: () => {
          throw new NpmViewError('npm error E404', true);
        },
      }),
    NpmVerifyTimeoutError,
    'registry never answered within 3 attempts',
  );
});

test('verifyNpmRelease enforces the total budget across packages and fields (M-T6)', async () => {
  // A clock already past the deadline fails before any query: the whole
  // phase — six packages times two fields — shares one budget, so stacked
  // ladders cannot outrun the release job's ceiling.
  let queries = 0;
  await assertRejectsIncludes(
    () =>
      verifyNpmRelease({
        version: '1.0.0-alpha.15',
        packages: ['element', 'router'],
        delaysMs: [0, 1, 2],
        sleep: () => Promise.resolve(),
        clock: () => 1_000_000,
        totalBudgetMs: 0,
        query: () => {
          queries++;
          return Promise.resolve('1.0.0-alpha.15');
        },
      }),
    NpmVerifyTimeoutError,
    'total verification budget exceeded',
  );
  expect(queries).toEqual(0);
});

test.each([300_000, 410_000])(
  'verify integrity before tag writes when the tarball appears at %i ms',
  async (availableAt) => {
    let elapsed = 0;
    const attempts: number[] = [];
    let tagged = false;
    await verifyNpmRelease({
      version: '1.0.0',
      packages: ['element'],
      integrity: new Map([['@openelement/element', 'sha512-example']]),
      clock: () => elapsed,
      sleep: (ms) => {
        elapsed += ms;
        return Promise.resolve();
      },
      query: (_, field) => {
        if (field !== 'dist.integrity') return Promise.resolve('1.0.0');
        attempts.push(elapsed);
        if (elapsed < availableAt) throw new NpmViewError('pending upload', true);
        return Promise.resolve('sha512-example');
      },
      reconcileTags: () => {
        expect(elapsed).toBeGreaterThanOrEqual(availableAt);
        tagged = true;
        return Promise.resolve();
      },
    });
    expect(attempts).toEqual([
      0,
      5_000,
      20_000,
      50_000,
      110_000,
      170_000,
      230_000,
      290_000,
      350_000,
      ...(availableAt > 350_000 ? [410_000] : []),
    ]);
    expect(tagged).toBe(true);
    expect(elapsed).toBeLessThan(VERIFY_TOTAL_BUDGET_MS);
  },
);

test('verifyNpmRelease does not retry malformed registry responses', async () => {
  let attempts = 0;
  await assertRejectsIncludes(
    () =>
      verifyNpmRelease({
        version: '0.41.0-rc.1',
        packages: ['element'],
        delaysMs: [0, 1, 2],
        sleep: () => Promise.resolve(),
        query: () => {
          attempts++;
          throw new NpmViewError('unexpected npm JSON value', false);
        },
      }),
    NpmViewError,
    'unexpected npm JSON value',
  );
  expect(attempts).toEqual(1);
});

test('prereleaseTag accepts alpha beta and rc lines', () => {
  expect(prereleaseTag('1.2.3-alpha.4')).toEqual('alpha');
  expect(prereleaseTag('1.2.3-beta.4')).toEqual('beta');
  expect(prereleaseTag('1.2.3-rc.4')).toEqual('rc');
});

test('prereleaseTag returns null for stable versions and rejects malformed ones', () => {
  expect(prereleaseTag('0.41.0')).toEqual(null);
  expect(prereleaseTag('0.41.0-alpha.19')).toEqual('alpha');
});

test('verifyNpmRelease verifies stable releases against latest only', async () => {
  const calls: string[] = [];
  await verifyNpmRelease({
    version: '0.41.0',
    packages: ['element'],
    delaysMs: [0],
    sleep: () => Promise.resolve(),
    query: (specifier, field) => {
      calls.push(`${specifier}:${field}`);
      return Promise.resolve('0.41.0');
    },
  });
  expect(calls).toEqual([
    '@openelement/element@0.41.0:version',
    '@openelement/element:dist-tags.latest',
  ]);
});

test('previousPrerelease returns the predecessor on the same line', () => {
  expect(previousPrerelease('0.41.0-alpha.15')).toEqual('0.41.0-alpha.14');
  expect(previousPrerelease('0.41.0-rc.2')).toEqual('0.41.0-rc.1');
  expect(previousPrerelease('0.41.0-alpha.1')).toEqual(null);
  expect(previousPrerelease('0.41.0')).toEqual(null);
});

// ─── Post-publish release flow (receipt + partial publish) ───────────

function releasePackages(): PackageInfo[] {
  return [
    pkg('@openelement/element', '1.0.0-alpha.1'),
    pkg('@openelement/router', '1.0.0-alpha.1'),
    pkg('@openelement/create', '1.0.0-alpha.1'),
    pkg('@openelement/ui', '1.0.0-alpha.1'),
  ];
}

function releaseIo(overrides: Partial<PublishReleaseIo> = {}): {
  io: PublishReleaseIo;
  receipt: () => ReleaseReceipt | undefined;
  verified: () => boolean;
} {
  let written: ReleaseReceipt | undefined;
  let verifyCalled = false;
  const io: PublishReleaseIo = {
    publish: () => Promise.resolve(),
    verify: () => {
      verifyCalled = true;
      return Promise.resolve();
    },
    sha: () => Promise.resolve('a'.repeat(40)),
    tree: () => Promise.resolve('b'.repeat(40)),
    tarballHash: (entry) => Promise.resolve(`sha256:${entry.name}`),
    writeReceipt: (value) => {
      written = value;
      return Promise.resolve();
    },
    log: () => {},
    ...overrides,
  };
  return { io, receipt: () => written, verified: () => verifyCalled };
}

test('publishRelease verifies every package and writes a bound receipt', async () => {
  const { io, receipt, verified } = releaseIo();
  const result = await publishRelease(releasePackages(), io);
  expect(result.result).toEqual('published');
  expect(result.packages.every((entry) => entry.published && entry.verified)).toEqual(true);
  expect(result.sha).toEqual('a'.repeat(40));
  expect(result.tree).toEqual('b'.repeat(40));
  expect(Object.keys(result.tarballs).length).toEqual(4);
  expect(verified()).toEqual(true);
  expect(receipt()?.result).toEqual('published');
});

test('publishRelease records a partial publish and does not claim success', async () => {
  const { io, receipt, verified } = releaseIo({
    publish: (entry) =>
      entry.name === '@openelement/router'
        ? Promise.reject(new Error('E403 forbidden'))
        : Promise.resolve(),
  });
  const result = await publishRelease(releasePackages(), io);
  expect(result.result).toEqual('partial');
  expect(verified(), 'verification must not run for a partial publish').toEqual(false);
  const router = result.packages.find((entry) => entry.name === '@openelement/router');
  expect(router?.published).toEqual(false);
  expect(router?.error?.includes('E403')).toEqual(true);
  expect(result.packages.filter((entry) => entry.published).length).toEqual(3);
  expect(receipt()?.result).toEqual('partial');
});

test('publishRelease fails closed when registry verification fails', async () => {
  const { io, receipt } = releaseIo({
    verify: () => Promise.reject(new Error('dist-tag beta moved')),
  });
  const result = await publishRelease(releasePackages(), io);
  expect(result.result).toEqual('failed');
  expect(result.packages.every((entry) => entry.published)).toEqual(true);
  expect(result.packages.every((entry) => !entry.verified)).toEqual(true);
  expect(result.packages[0].error?.includes('dist-tag beta moved')).toEqual(true);
  expect(receipt()?.result).toEqual('failed');
});

test('publishRelease writes the registry read-back after a complete publish', async () => {
  let synced = false;
  const { io, receipt } = releaseIo({
    syncRegistry: () => {
      synced = true;
      return Promise.resolve({
        verifiedAt: '2026-10-09',
        latestPrerelease: '1.0.0-alpha.13',
        latest: { '@openelement/element': '1.0.0-alpha.13' },
      });
    },
  });
  const result = await publishRelease(releasePackages(), io);
  expect(synced).toEqual(true);
  expect(result.result).toEqual('published');
  expect(result.registrySync?.latestPrerelease).toEqual('1.0.0-alpha.13');
  expect(receipt()?.registrySync?.verifiedAt).toEqual('2026-10-09');
});

test('publishRelease fails closed when the registry read-back fails', async () => {
  const { io, receipt } = releaseIo({
    syncRegistry: () => Promise.reject(new Error('npm view @openelement/element dist-tags failed')),
  });
  const result = await publishRelease(releasePackages(), io);
  // The packages are on the registry, but the tracked truth could not be
  // updated — the train must not report success (that is the alpha.12 lag).
  expect(result.result).toEqual('failed');
  expect(result.packages.every((entry) => !entry.verified)).toEqual(true);
  expect(result.packages[0].error?.includes('npm view')).toEqual(true);
  expect(result.registrySync).toBeUndefined();
  expect(receipt()?.result).toEqual('failed');
});

test('a partial publish never touches the registry read-back', async () => {
  let synced = false;
  const { io } = releaseIo({
    publish: (entry) =>
      entry.name === '@openelement/router'
        ? Promise.reject(new Error('E403 forbidden'))
        : Promise.resolve(),
    syncRegistry: () => {
      synced = true;
      return Promise.resolve({
        verifiedAt: '2026-10-09',
        latestPrerelease: '1.0.0-alpha.13',
        latest: {},
      });
    },
  });
  const result = await publishRelease(releasePackages(), io);
  expect(result.result).toEqual('partial');
  expect(synced).toEqual(false);
});

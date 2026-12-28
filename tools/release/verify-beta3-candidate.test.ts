import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { afterEach, expect, test } from 'vitest';
import { npmTarballName } from '../lib/package-graph.ts';

const repoRoot = resolve(import.meta.dirname, '../..');
const helperUrl = pathToFileURL(
  resolve(import.meta.dirname, 'verify-beta3-candidate-lib.mjs'),
).href;
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots.length = 0;
});

function runHelper(root: string, expression: string) {
  const script = [
    `import { CANDIDATE_PACKAGES, candidateTarballName, candidateTarballs, node22NodeArgs, node22ScriptsShell, node22ShellArgs, readConsumerDependencySpecs, readProductVersion } from ${JSON.stringify(helperUrl)};`,
    `const root = ${JSON.stringify(root)};`,
    `const result = await (async () => (${expression}))();`,
    `console.log(JSON.stringify(result));`,
  ].join('\n');
  return spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
  });
}

async function writePackageManifests(root: string, versions: Record<string, string>) {
  for (const name of ['element', 'router', 'create']) {
    await mkdir(join(root, 'packages', name), { recursive: true });
    await writeFile(
      join(root, 'packages', name, 'package.json'),
      JSON.stringify({ name: `@openelement/${name}`, version: versions[name] }),
    );
  }
}

test('candidate tarball names follow the package versions and npm archive naming', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-candidate-version-'));
  roots.push(root);
  await writePackageManifests(root, {
    element: '1.0.0-beta.4',
    router: '1.0.0-beta.4',
    create: '1.0.0-beta.4',
  });
  const result = runHelper(
    root,
    `({ version: await readProductVersion(root), tarballs: candidateTarballs('/tmp/candidate', await readProductVersion(root)), names: CANDIDATE_PACKAGES })`,
  );
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({
    version: '1.0.0-beta.4',
    tarballs: ['element', 'router', 'create'].map((name) =>
      join(
        '/tmp/candidate',
        npmTarballName({ name: `@openelement/${name}`, version: '1.0.0-beta.4' }),
      ),
    ),
    names: ['element', 'router', 'create'],
  });
});

test('the real workspace yields its current product version', async () => {
  const manifests = await Promise.all(
    ['element', 'router', 'create'].map(
      async (name) =>
        JSON.parse(await readFile(join(repoRoot, 'packages', name, 'package.json'), 'utf8')) as {
          version: string;
        },
    ),
  );
  expect(new Set(manifests.map((manifest) => manifest.version)).size).toBe(1);
  const result = runHelper(repoRoot, 'readProductVersion(root)');
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toBe(manifests[0]!.version);
});

test('mismatched package versions fail closed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-candidate-mismatch-'));
  roots.push(root);
  await writePackageManifests(root, {
    element: '1.0.0-beta.4',
    router: '1.0.0-beta.5',
    create: '1.0.0-beta.4',
  });
  const result = runHelper(root, 'readProductVersion(root)');
  expect(result.status).not.toBe(0);
  expect(result.stderr).toMatch(/package versions differ|version/i);
});

test('consumer toolchain pins come from the root manifest', async () => {
  const rootManifest = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8')) as {
    devDependencies: Record<string, string>;
  };
  const result = runHelper(repoRoot, 'readConsumerDependencySpecs(root)');
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual(
    ['vite', 'typescript', '@types/node'].map(
      (name) => `${name}@${rootManifest.devDependencies[name]}`,
    ),
  );
});

test('the packed-consumer workflow derives the version instead of hardcoding one', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/autoflow-ci.yml', import.meta.url),
    'utf8',
  );
  const parsed = parse(workflow) as {
    jobs?: Record<string, { steps?: Array<{ name?: string; run?: string }> }>;
  };
  const packSteps = parsed.jobs?.pack?.steps ?? [];
  const proof = packSteps.find((step) => step.run?.includes('verify-beta3-candidate.mjs'));
  expect(proof).toBeDefined();
  expect(proof?.run).toContain('verify-beta3-candidate-lib.mjs');
  expect(proof?.run).toContain('readProductVersion');
  expect(proof?.run).toContain('--node22');
  expect(proof?.run).not.toMatch(/1\.0\.0-beta\.\d/);
  expect(proof?.run).not.toMatch(/openelement-(?:element|router|create)-\d+\.\d+\.\d+/);
});

test('the packed-consumer verifier reads version/pins dynamically and has a clear usage error', async () => {
  const source = await readFile(new URL('./verify-beta3-candidate.mjs', import.meta.url), 'utf8');
  expect(source).toContain('verify-beta3-candidate-lib.mjs');
  expect(source).not.toMatch(/1\.0\.0-beta\.\d/);
  expect(source).not.toContain("'vite@8.1.7'");
  expect(source).not.toContain("'typescript@6.0.3'");
  expect(source).not.toContain("'@types/node@26.5.0'");
});

test('the --node22 packed verifier runs scaffold and HTTP package scripts on Node 22.12.0', async () => {
  const source = await readFile(new URL('./verify-beta3-candidate.mjs', import.meta.url), 'utf8');
  // Both the Create scaffold and every installed HTTP scaffold must run their
  // typecheck/build/test scripts through Node 22.12.0, not the host Node.
  expect(source).toContain('runPackageScriptsUnderNode22(scaffoldDir)');
  expect(source).toContain('runPackageScriptsUnderNode22(directory)');
  expect(source).toContain('node22ScriptsShell');
  expect(source).toContain('node22ShellArgs');
  expect(source).toContain("'--http=' + mode");
  expect(source).not.toMatch(/execFileSync\('npm', \['run', script\]/);
  const result = runHelper(
    repoRoot,
    `({
      node: node22NodeArgs(['http.mjs']),
      args: node22ShellArgs(node22ScriptsShell(['typecheck', 'build', 'test'])),
      shell: node22ScriptsShell(['typecheck', 'build', 'test']),
    })`,
  );
  expect(result.status, result.stderr).toBe(0);
  const probed = JSON.parse(result.stdout) as {
    node: string[];
    args: string[];
    shell: string;
  };
  expect(probed.node).toEqual([
    'exec',
    '--yes',
    '--package=node@22.12.0',
    '--',
    'node',
    'http.mjs',
  ]);
  expect(probed.args.slice(0, 6)).toEqual([
    'exec',
    '--yes',
    '--package=node@22.12.0',
    '--',
    'sh',
    '-c',
  ]);
  expect(probed.shell).toContain('node -v');
  expect(probed.shell).toContain('test "$(node -v)" = "v22.12.0"');
  // Bare Node 22.12.0 is the contract; the verifier must not mask a missing
  // router config-loader compatibility path with Node options.
  expect(probed.shell).not.toContain('NODE_OPTIONS');
  expect(probed.shell).not.toContain('--experimental-strip-types');
  for (const script of ['typecheck', 'build', 'test']) {
    expect(probed.shell).toContain(`npm run ${script}`);
  }
  expect(source).not.toContain('NODE_OPTIONS');
  expect(source).not.toContain('--experimental-strip-types');
});

test('Base CI runs the Oros tests', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/autoflow-ci.yml', import.meta.url),
    'utf8',
  );
  const parsed = parse(workflow) as {
    jobs?: Record<string, { steps?: Array<{ name?: string; run?: string }> }>;
  };
  const testSteps = parsed.jobs?.test?.steps ?? [];
  expect(
    testSteps.some((step) =>
      step.run?.includes('vp run --no-cache --fail-if-no-match --filter @openelement/oros test'),
    ),
  ).toBe(true);
});

/**
 * consumer-packaged-starter-setup.ts — the scratch-tree setup of the
 * packed-artifact starter consumer walkthrough.
 *
 * Resolves the retained pack:dry-run tarballs, stages the hermetic npm install
 * that prevents any resolution path from escaping to the registry, and
 * scaffolds the canonical starter through the packed @openelement/create CLI.
 */

import { runCommand } from '../lib/node-command.ts';
import { probeCreateInitializerAlias } from './published-consumer-create-alias.ts';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

import { PACKAGE_VERSION } from '../lib/release-roster.ts';
import {
  consumerPnpmOverridesYaml,
  packedFileSpecs,
  resolvePackedAppTarballs,
} from './consumer-packaged-tarballs.ts';
import { ROOT_DEV_PINS } from '../lib/root-dev-pins.ts';
import {
  TAILWIND_STARTER_PIN,
  CREATE_VERSION,
  OROS_STARTER_VERSION,
} from '../../packages/create/src/version.ts';
import { tmpdir } from 'node:os';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CREATE_BIN } from './npm-manifest.ts';
import {
  CONSUMER_NPM_FLAGS,
  repoRoot,
  assertConsumerDoesNotResolveIntoRepository,
  assertRouterPeersAbsent,
  runProcess,
  NPM_INSTALL_TIMEOUT_MS,
} from './consumer-packaged-process.ts';

/** The scratch state the manifest, build and leg phases consume. */
export interface PackedStarterSetup {
  tmp: string;
  scaffoldHost: string;
  starter: string;
  npmEnv: Record<string, string>;
  tarballFor: (name: string) => string;
}

function starterTarballLookup(tarballs: readonly { name: string; path: string }[]) {
  const paths = new Map(tarballs.map(({ name, path }) => [name, path]));
  return (name: string) => {
    const path = paths.get(name);
    if (!path) throw new Error('Missing packed starter dependency: ' + name);
    return path;
  };
}

// The smoke suite uses the app created by the offline initializer probe. The release walkthrough
// below separately checks npm's installed binary and its dependency isolation.
export async function scaffoldPackedStarter(appDir: string, prepacked: boolean) {
  if (!prepacked)
    await runCommand('pnpm', ['--dir', 'tools/release', 'run', 'pack:dry-run'], {
      stdin: 'null',
      cwd: repoRoot,
    });
  const tarballFor = starterTarballLookup(
    await resolvePackedAppTarballs([
      '@openelement/element',
      '@openelement/router',
      '@openelement/create',
    ]),
  );
  await probeCreateInitializerAlias(tarballFor('@openelement/create'), appDir);
  await stageShowcaseStarter(appDir, tarballFor);
}

/** See the file header; prepares the scratch consumer inside `tmp`. */
export async function preparePackedStarter(tmp: string): Promise<PackedStarterSetup> {
  const npmEnv = {
    NPM_CONFIG_CACHE: join(tmpdir(), 'openelement-packed-consumer-npm-cache-v1'),
  };
  const tarballs = await resolvePackedAppTarballs();
  const tarballFor = starterTarballLookup(tarballs);
  const pinnedTarballs = packedFileSpecs(tarballs);
  // Keep the CLI host beside the app trees so node cannot resolve a missing
  // application dependency through this host's broader SDK installation.
  const scaffoldHost = join(tmp, 'scaffold-host');
  await mkdir(scaffoldHost);
  await writeFile(
    join(scaffoldHost, 'package.json'),
    `${JSON.stringify(
      {
        name: 'openelement-packed-starter-consumer',
        private: true,
        dependencies: pinnedTarballs,
        overrides: pinnedTarballs,
      },
      null,
      2,
    )}\n`,
  );
  const install = await runProcess(
    'npm',
    ['install', ...CONSUMER_NPM_FLAGS, '--fetch-timeout=300000'],
    scaffoldHost,
    { timeoutMs: NPM_INSTALL_TIMEOUT_MS, env: npmEnv },
  );
  if (!install.success) throw new Error(`Packed package installation failed:\n${install.output}`);

  // Exercise both templates through the installed bin before rewiring dependencies.
  const createBinName = Object.keys(CREATE_BIN).sort()[0];
  async function scaffold(...args: string[]) {
    const result = await runProcess(
      'npm',
      ['exec', '--offline', '--', createBinName, ...args, '--no-install'],
      scaffoldHost,
      { timeoutMs: NPM_INSTALL_TIMEOUT_MS, env: npmEnv },
    );
    assert.ok(result.success, result.output);
    return result.output;
  }

  const router = join(scaffoldHost, 'node_modules/@openelement/router');
  const { bin } = JSON.parse(await readFile(join(router, 'package.json'), 'utf8'));
  assert.equal(bin.oe, bin.openelement);
  assert.match(await readFile(join(router, bin.oe), 'utf8'), /^#!\/usr\/bin\/env node/);

  assert.match(await scaffold('--template', 'oros'), /Edit docs\/index\.md/);
  const docs = join(scaffoldHost, 'my-docs');
  assert.deepEqual(JSON.parse(await readFile(join(docs, 'package.json'), 'utf8')), {
    name: 'my-docs',
    version: '0.0.0',
    private: true,
    type: 'module',
    engines: { node: '>=22.18' },
    scripts: {
      dev: 'oros dev',
      build: 'oros build',
      preview: 'oros preview',
      manual: 'oros manual',
    },
    devDependencies: { '@openelement/oros': '>=' + OROS_STARTER_VERSION },
  });
  for (const file of [
    '.gitignore',
    'oros.config.mjs',
    'docs/index.md',
    'docs/guide.md',
    'docs/api.md',
    'docs/zh/index.md',
    'docs/zh/guide.md',
    'docs/zh/api.md',
  ])
    assert.ok(existsSync(join(docs, file)), 'Missing Oros file ' + file);
  assert.ok(!existsSync(join(docs, 'theme.css')), 'The default theme ships inside Oros');
  assert.match(await readFile(join(docs, 'oros.config.mjs'), 'utf8'), /search: true/);
  assert.match(await readFile(join(docs, 'docs/index.md'), 'utf8'), /Welcome to my-docs/);
  assert.ok(!existsSync(join(docs, 'app')));

  const output = await scaffold('starter');
  // The handoff box carries the generator version that actually produced the
  // scaffold: a cached `npx`/`npm exec` run resolves whatever copy it first
  // downloaded, so this line is the only signal a stale generator leaves.
  // Compared against the packed CLI's own CREATE_VERSION on the packed
  // surface, not against a hand-written literal.
  if (!output.includes(`@openelement/create ${CREATE_VERSION}`)) {
    throw new Error(
      `Packed create CLI handoff box does not name its version ` +
        `(@openelement/create ${CREATE_VERSION}):\n${output}`,
    );
  }
  const starter = join(tmp, 'starter');
  await rename(join(scaffoldHost, 'starter'), starter);
  return { tmp, scaffoldHost, starter, npmEnv, tarballFor };
}

interface PackedStarterManifest {
  packageManager?: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
}

export async function readPackedStarterManifest(starter: string): Promise<PackedStarterManifest> {
  return JSON.parse(await readFile(join(starter, 'package.json'), 'utf8')) as PackedStarterManifest;
}

/** Rewire the generated app to consume the same retained tarballs as the scaffold host. */
export async function stagePackedStarterDependencies(
  { starter, tarballFor }: Pick<PackedStarterSetup, 'starter' | 'tarballFor'>,
  manifest: PackedStarterManifest,
  additionalFrameworkDependencies: readonly string[] = [],
): Promise<void> {
  for (const name of [
    '@openelement/router',
    '@openelement/element',
    ...additionalFrameworkDependencies,
  ]) {
    manifest.dependencies[name] = pathToFileURL(tarballFor(name)).href;
  }
  // The probe resolves Playwright inside the scratch app and uses the browser
  // binaries installed for the workspace root's version.
  await writeFile(join(starter, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  if (existsSync(join(starter, 'pnpm-workspace.yaml')))
    throw new Error('The starter must leave workspace configuration to the consumer');
  const frameworkPackages = [
    '@openelement/element',
    '@openelement/router',
    ...additionalFrameworkDependencies,
  ];
  await writeFile(
    join(starter, 'pnpm-workspace.yaml'),
    consumerPnpmOverridesYaml(frameworkPackages.map((name) => ({ name, path: tarballFor(name) }))),
  );
}

/** Check both installs so neither the scaffold host nor its app can borrow workspace modules. */
export async function installPackedStarterDependencies(
  { scaffoldHost, starter }: PackedStarterSetup,
  { installLabel, consumerLabel }: { installLabel: string; consumerLabel: string },
): Promise<void> {
  const install = await runProcess('pnpm', ['install', '--no-frozen-lockfile'], starter, {
    timeoutMs: NPM_INSTALL_TIMEOUT_MS,
  });
  if (!install.success)
    throw new Error(`${installLabel} dependency install failed:\n${install.output}`);
  assertRouterPeersAbsent(starter, ['@hono/vite-dev-server']);
  for (const root of [scaffoldHost, starter]) {
    await assertConsumerDoesNotResolveIntoRepository(join(root, 'node_modules'), consumerLabel);
  }
}

/** Verify the unmodified Create output before substituting local archives. */
export async function stageShowcaseStarter(
  starter: string,
  tarballFor: PackedStarterSetup['tarballFor'],
) {
  const manifest = await readPackedStarterManifest(starter);
  const { dependencies, devDependencies, scripts } = manifest;
  assert.deepEqual(
    dependencies,
    {
      '@openelement/router': '>=' + PACKAGE_VERSION,
      '@openelement/element': '>=' + PACKAGE_VERSION,
    },
    'Unexpected starter runtime dependencies',
  );
  assert.equal(manifest.packageManager, undefined);
  assert.doesNotMatch(JSON.stringify(manifest), /catalog:/);
  assert.equal(devDependencies['vite-plus'], undefined);
  // Beta 3 three-package line: compiler/protocol are private and inlined;
  // the starter must not depend on them directly.
  assert.equal(devDependencies['@openelement/compiler'], undefined);
  assert.equal(devDependencies['@openelement/protocol'], undefined);
  const router = JSON.parse(
    await readFile(new URL('../../packages/router/package.json', import.meta.url), 'utf8'),
  );
  assert.equal(router.dependencies?.vite, undefined);
  assert.equal(router.peerDependencies.vite, `>=${ROOT_DEV_PINS.vite}`);
  assert.equal(router.peerDependenciesMeta.vite.optional, true);
  assert.equal(router.devDependencies.vite, ROOT_DEV_PINS.vite);
  for (const [name, pin] of Object.entries({
    vite: ROOT_DEV_PINS.vite,
    tailwindcss: TAILWIND_STARTER_PIN,
    '@tailwindcss/vite': TAILWIND_STARTER_PIN,
  }))
    assert.equal(devDependencies[name], pin, 'Incorrect starter pin for ' + name);
  for (const script of ['dev', 'build', 'start']) assert.equal(scripts[script], 'oe ' + script);
  for (const script of ['typecheck', 'lint', 'test'])
    assert.equal(typeof scripts[script], 'string', 'Missing starter script ' + script);
  assert.equal(scripts.preview, undefined);
  for (const path of [
    '.gitignore',
    'README.md',
    'app/routes/index.tsx',
    'app/routes/about.tsx',
    'app/routes/api/ping.ts',
    'app/routes/404.tsx',
    'app/layout.tsx',
    'app/styles/theme.css',
    'app/components/my-counter.tsx',
    'app/components/my-counter.css',
    'app/components/live-timer.tsx',
    'app/components/live-timer.css',
    'tests/ping.test.ts',
  ])
    assert.ok(existsSync(join(starter, path)), 'Missing starter file ' + path);
  assert.match((await readFile(join(starter, '.node-version'), 'utf8')).trim(), /^\d+\.\d+\.\d+$/);
  assert.deepEqual((await readdir(starter)).filter((file) => /\.jsonc?$/i.test(file)).sort(), [
    'package.json',
    'tsconfig.json',
  ]);
  for (const file of ['.npmrc', 'app/components/page-home.tsx'])
    assert.ok(!existsSync(join(starter, file)), 'Unexpected starter file ' + file);
  const generatedDependencies = { ...dependencies, ...devDependencies };
  await stagePackedStarterDependencies({ starter, tarballFor }, manifest);
  return generatedDependencies;
}

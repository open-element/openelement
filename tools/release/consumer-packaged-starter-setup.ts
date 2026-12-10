/**
 * consumer-packaged-starter-setup.ts — the scratch-tree setup of the
 * packed-artifact starter consumer walkthrough
 * (tools/release/consumer-packaged-starter.ts).
 *
 * Resolves the retained pack:dry-run tarballs, stages the hermetic npm install
 * that prevents any resolution path from escaping to the registry, and
 * scaffolds the canonical starter through the packed @openelement/create CLI.
 */

import { tmpdir } from 'node:os';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CREATE_BIN } from './npm-manifest.ts';
import { CREATE_VERSION } from '../../packages/create/src/version.ts';
import { loadRootDevPin } from '../lib/root-dev-pins.ts';
import {
  readStarterPnpmOverrides,
  STARTER_DEV_SERVER_PNPM_OVERRIDES,
} from '../repo/starter-pnpm-config.ts';
import {
  consumerPnpmOverridesYaml,
  resolvePackedAppTarballs,
} from './consumer-packaged-tarballs.ts';
import {
  assertConsumerDoesNotResolveIntoRepository,
  assertInstalledDevServerOverrides,
  runConsumer,
} from './consumer-packaged-process.ts';
import { NPM_INSTALL_TIMEOUT_MS } from './consumer-packaged-starter-constants.ts';

/** The scratch state the manifest, build and leg phases consume. */
export interface PackedStarterSetup {
  tmp: string;
  scaffoldHost: string;
  starter: string;
  npmEnv: Record<string, string>;
  tarballFor: (name: string) => string;
}

/** See the file header; prepares the scratch consumer inside `tmp`. */
export async function preparePackedStarter(
  tmp: string,
  consumerName = 'openelement-packed-starter-consumer',
): Promise<PackedStarterSetup> {
  const npmEnv = {
    NPM_CONFIG_CACHE: join(tmpdir(), 'openelement-packed-consumer-npm-cache-v1'),
  };
  const tarballs = await resolvePackedAppTarballs();
  const tarballFor = (name: string): string => {
    const tarball = tarballs.find((candidate) => candidate.name === name);
    if (!tarball) throw new Error(`Missing packed starter dependency: ${name}`);
    return tarball.path;
  };
  // Pin both direct and transitive dependencies before npm resolves the
  // unpublished versions. Passing tarballs on the command line can hit EOVERRIDE.
  const pinnedTarballs = Object.fromEntries(
    tarballs.map(({ name, path }) => [name, `file:${path}`]),
  );
  // Keep the CLI host beside the app trees so node cannot resolve a missing
  // application dependency through this host's broader SDK installation.
  const scaffoldHost = join(tmp, 'scaffold-host');
  await mkdir(scaffoldHost);
  await writeFile(
    join(scaffoldHost, 'package.json'),
    `${JSON.stringify(
      {
        name: consumerName,
        private: true,
        dependencies: pinnedTarballs,
        overrides: pinnedTarballs,
      },
      null,
      2,
    )}\n`,
  );
  const install = await runConsumer(
    'npm',
    ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-timeout=300000'],
    scaffoldHost,
    { timeoutMs: NPM_INSTALL_TIMEOUT_MS, env: npmEnv },
  );
  if (!install.success) throw new Error(`Packed package installation failed:\n${install.output}`);

  // The packed Create CLI runs through its real npm bin: the manifest declares
  // the bins (npm-manifest.ts CREATE_BIN), npm materializes them as
  // node_modules/.bin shims at install time, and `npm exec <bin> -- <args>`
  // resolves the local shim without touching the registry. The packed CLI is
  // node-hosted (its source is node:*-ported, shebang `#!/usr/bin/env node`)
  // and only scaffolds files: no prompts, no native bindings.
  const createBinName = Object.keys(CREATE_BIN).sort()[0];
  // --no-install: this consumer rewires the framework dependencies to this
  // checkout's tarballs before installing; the CLI's default registry install
  // would fetch published copies the rewire immediately discards.
  const create = await runConsumer(
    'npm',
    ['exec', createBinName, '--', 'starter', '--no-install'],
    scaffoldHost,
    { timeoutMs: NPM_INSTALL_TIMEOUT_MS, env: npmEnv },
  );
  if (!create.success) throw new Error(`Packed starter generation failed:\n${create.output}`);
  // The handoff box carries the generator version that actually produced the
  // scaffold: a cached `npx`/`npm exec` run resolves whatever copy it first
  // downloaded, so this line is the only signal a stale generator leaves.
  // Compared against the packed CLI's own CREATE_VERSION on the packed
  // surface, not against a hand-written literal.
  if (!create.output.includes(`@openelement/create ${CREATE_VERSION}`)) {
    throw new Error(
      `Packed create CLI handoff box does not name its version ` +
        `(@openelement/create ${CREATE_VERSION}):\n${create.output}`,
    );
  }
  const starter = join(tmp, 'starter');
  await rename(join(scaffoldHost, 'starter'), starter);
  return { tmp, scaffoldHost, starter, npmEnv, tarballFor };
}

interface PackedStarterManifest {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
}

export async function readPackedStarterManifest(starter: string): Promise<PackedStarterManifest> {
  return JSON.parse(await readFile(join(starter, 'package.json'), 'utf8')) as PackedStarterManifest;
}

/** Rewire the generated app to consume the same retained tarballs as the scaffold host. */
export async function stagePackedStarterDependencies(
  { starter, tarballFor }: PackedStarterSetup,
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
  manifest.devDependencies['@playwright/test'] = loadRootDevPin('@playwright/test');
  await writeFile(join(starter, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  const shippedOverrides = await readStarterPnpmOverrides(
    starter,
    'Packed starter',
    STARTER_DEV_SERVER_PNPM_OVERRIDES,
  );
  const frameworkPackages = [
    '@openelement/protocol',
    '@openelement/element',
    '@openelement/compiler',
    '@openelement/router',
    ...additionalFrameworkDependencies,
  ];
  await writeFile(
    join(starter, 'pnpm-workspace.yaml'),
    consumerPnpmOverridesYaml(
      frameworkPackages.map((name) => ({ name, path: tarballFor(name) })),
      shippedOverrides,
    ),
  );
}

/** Check both installs so neither the scaffold host nor its app can borrow workspace modules. */
export async function installPackedStarterDependencies(
  { scaffoldHost, starter }: PackedStarterSetup,
  {
    installLabel,
    consumerLabel,
    checkDevServerOverrides = false,
  }: { installLabel: string; consumerLabel: string; checkDevServerOverrides?: boolean },
): Promise<void> {
  const install = await runConsumer('pnpm', ['install', '--no-frozen-lockfile'], starter, {
    timeoutMs: NPM_INSTALL_TIMEOUT_MS,
  });
  if (!install.success)
    throw new Error(`${installLabel} dependency install failed:\n${install.output}`);
  if (checkDevServerOverrides) await assertInstalledDevServerOverrides(starter);
  for (const root of [scaffoldHost, starter]) {
    await assertConsumerDoesNotResolveIntoRepository(join(root, 'node_modules'), consumerLabel);
  }
}

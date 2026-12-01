/**
 * consumer-packaged-starter-setup.ts — the scratch-tree setup of the
 * packed-artifact starter consumer walkthrough
 * (tools/release/consumer-packaged-starter.ts).
 *
 * Resolves the retained pack:dry-run tarballs, stages the hermetic npm install
 * that prevents any resolution path from escaping to the registry, and
 * scaffolds the canonical starter through the packed @openelement/create CLI.
 */

import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { RETAINED_PACKAGE_NAMES } from '../repo/project-constants.ts';
import { readPackages } from '../lib/package-graph.ts';
import { tarballPath } from '../lib/npm-tarball.ts';
import { CREATE_BIN } from './npm-manifest.ts';
import { CREATE_VERSION } from '../../packages/create/src/version.ts';
import { assertPackedTarballsFresh, runConsumer } from './consumer-packaged-shared.ts';
import { NPM_INSTALL_TIMEOUT_MS, repoRoot } from './consumer-packaged-starter-constants.ts';

/** The scratch state the manifest, build and leg phases consume. */
export interface PackedStarterSetup {
  tmp: string;
  npmEnv: Record<string, string>;
  tarballs: string[];
  tarballFor: (name: string) => string;
  routerTarball: string;
  elementTarball: string;
}

/** See the file header; prepares the scratch consumer inside `tmp`. */
export async function preparePackedStarter(tmp: string): Promise<PackedStarterSetup> {
  const npmEnv = {
    NPM_CONFIG_CACHE: join(tmpdir(), 'openelement-packed-consumer-npm-cache-v1'),
  };
  // Cover the canonical retained package line (#828) with the shared tarball
  // naming helper (#793) so a new package cannot escape the smoke.
  const workspacePackages = await readPackages();
  const tarballFor = (name: string): string => {
    const pkg = workspacePackages.find((candidate) => candidate.name === name);
    if (!pkg) throw new Error(`Retained package missing from workspace graph: ${name}`);
    return join(repoRoot, tarballPath(pkg));
  };
  const tarballs = RETAINED_PACKAGE_NAMES.map(tarballFor);
  const routerTarball = tarballFor('@openelement/router');
  const elementTarball = tarballFor('@openelement/element');
  for (const tarball of tarballs) {
    if (!existsSync(tarball)) {
      throw new Error(
        `Missing packed release artifact: ${tarball} (run \`pnpm --dir tools/release run pack:dry-run\` first)`,
      );
    }
  }
  await assertPackedTarballsFresh(tarballs);

  // The npm half of the hermetic seal, mirroring the pnpm carrier written
  // into the starter below (consumerPnpmOverridesYaml). npm resolves a
  // tarball's inter-package edges (e.g. @openelement/router ->
  // @openelement/compiler@1.0.0-alpha.16) as registry specs: argv tarballs
  // join the root only after the nested ranges resolve, so the unpublished
  // exact version queries registry.npmjs.org and the install dies at
  // ETARGET/notarget. Sealing every retained name to its own packed tarball
  // in a scratch manifest's dependencies AND overrides keeps every
  // resolution path on these tarballs — before the publish, where the
  // registry has no such version, and after it, where a published copy would
  // otherwise mix into the packed proof. The specs live in the manifest
  // rather than argv because npm rejects an override for a directly-installed
  // argv name (EOVERRIDE).
  const pinnedTarballs = Object.fromEntries(
    RETAINED_PACKAGE_NAMES.map((name) => [name, `file:${tarballFor(name)}`]),
  );
  await writeFile(
    join(tmp, 'package.json'),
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
  const install = await runConsumer(
    'npm',
    ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-timeout=300000'],
    tmp,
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
    tmp,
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
  return { tmp, npmEnv, tarballs, tarballFor, routerTarball, elementTarball };
}

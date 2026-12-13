/**
 * `consumer:packaged` runs the starter and UI appliance from the packaged
 * Create CLI. The npm scaffold host installs the retained release tarballs
 * outside the repository. Each app is a sibling of that host and owns a
 * separate pnpm install pinned to those tarballs.
 *
 * The starter checks its shipped scripts, HTTP and browser behavior, preview
 * refusal and package boundaries. The scaffold host also checks the public
 * Protocol diagnostics API.
 */

import { tmpdir } from 'node:os';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { exerciseServer, runConsumer } from './consumer-packaged-shared.ts';
import { PACKAGE_VERSION } from '../repo/project-constants.ts';
import { preparePackedStarter } from './consumer-packaged-starter-setup.ts';
import { qualifyPackedStarterManifest } from './consumer-packaged-starter-manifest.ts';
import { runPackedStarterBuild } from './consumer-packaged-starter-build.ts';
import { runPackedStarterServerLegs } from './consumer-packaged-starter-legs.ts';
import { qualifyPackedUiAppliance } from './consumer-packaged-ui-app.ts';

async function main(): Promise<void> {
  const buildOnly = process.argv.includes('--build-only');
  const tmp = await mkdtemp(join(tmpdir(), 'openelement-packaged-starter-'));
  try {
    const setup = await preparePackedStarter(tmp);
    const uiSetup = process.argv.includes('--with-ui')
      ? { ...setup, starter: join(tmp, 'ui-starter') }
      : undefined;
    // Start the UI appliance from pristine scaffold bytes before the starter
    // installs dependencies or generates build output.
    if (uiSetup) await cp(setup.starter, uiSetup.starter, { recursive: true });
    const { starter, generatedDependencies } = await qualifyPackedStarterManifest(setup);

    if (!buildOnly) {
      // Lifecycle leg 1 — dev: the packed starter must boot the real vite dev
      // server (through the starter's `oe dev` script, the router bin's own dev
      // subcommand) and SSR-render the index route over HTTP, not just exit
      // green. The flags are the ones `oe dev` parses and forwards to Vite.
      // The host is pinned: vite's default 'localhost' binding is IPv6-first on
      // some platforms while the HTTP probes target 127.0.0.1.
      await exerciseServer({
        label: 'Packed starter dev server',
        launch: (port) => ({
          command: 'pnpm',
          args: ['run', 'dev', '--port', String(port), '--host', '127.0.0.1', '--strictPort'],
        }),
        cwd: starter,
        probes: [
          ['/', 'Rendered before JavaScript arrives'],
          ['/about', 'client/open-page-hmr.js'],
          ['/client/open-page-hmr.js', 'open:page-text'],
        ],
      });

      // Lifecycle leg 2 — typecheck: `tsc --noEmit` through the starter's own
      // script.
      const typecheck = await runConsumer('pnpm', ['run', 'typecheck'], starter);
      if (!typecheck.success) {
        throw new Error(`Packed starter typecheck failed:\n${typecheck.output}`);
      }
      console.log(`Packed starter typecheck passed for ${PACKAGE_VERSION}.`);

      // Lifecycle leg 3 — run the starter's shipped Node test for /api/ping.
      const test = await runConsumer('pnpm', ['run', 'test'], starter);
      if (!test.success) throw new Error(`Packed starter test script failed:\n${test.output}`);
      console.log('Packed starter test script passed.');
    }

    await runPackedStarterBuild(starter, generatedDependencies);

    if (buildOnly) {
      console.log(
        `STARTER-BUILD-OK ${PACKAGE_VERSION} (build-only: server/browser/diagnostics legs skipped)`,
      );
      return;
    }
    await runPackedStarterServerLegs({
      starter,
      consumerRoot: setup.scaffoldHost,
      npmEnv: setup.npmEnv,
    });
    if (uiSetup) await qualifyPackedUiAppliance(uiSetup);
  } finally {
    await rm(tmp, { recursive: true }).catch(() => undefined);
  }
}

if (import.meta.main) await main();

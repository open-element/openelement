/**
 * Packed-artifact starter consumer walkthrough.
 *
 * The observational rule for packaging defects: qualify the PACKED artifact,
 * never the workspace source. This tool installs the five pack:dry-run
 * tarballs into a scratch consumer OUTSIDE the repository (so the router's
 * workspace auto-alias in workspace-alias.ts cannot substitute workspace
 * source for the packed modules), scaffolds the canonical starter through the
 * packed @openelement/create CLI (non-interactive, so the Tailwind-ON
 * default form, #1524), installs the starter's own dependency
 * surface through pnpm (the @openelement/* pins rewired to the same current-
 * SHA tarballs), and then exercises the full external consumer lifecycle
 * exactly as an adopter would on the B5 Node/pnpm surface (ADR-0161):
 *
 *   install  the starter's package.json resolves through a real pnpm install
 *            (the scaffold is package-manager neutral: it pins `vite` itself
 *            at the router's own version and ships no workspace file — the
 *            harness writes its OWN overrides carrier into this scratch tree,
 *            see the pinning block before the install)
 *   dev      the router bin's dev server (`oe dev`) boots and SSR-renders /
 *            over HTTP
 *   typecheck the starter's own `typecheck` script (tsc --noEmit)
 *   test     the starter's own `test` script
 *   build    real SSG build; must emit dist/server/index.js (request-time),
 *            the structured build manifest (3 page routes + 1 API route, no
 *            page errors), the prerendered index and about pages, and the
 *            public asset copy
 *   boundary the generated SSR bundle (dist/server/entry.js) imports only the
 *            starter's product dependency surface — no @openelement/*
 *            specifier outside package.json may survive into the bundle
 *            (a packed starter must never need workspace aliases)
 *   start    the `start` script (the router's `oe` bin) serves
 *            static + request-time + API routes over HTTP
 *   browser  packed three-browser matrix (chromium+firefox+webkit): the
 *            starter island hydrates in place, interaction patches without a
 *            full reload, and request-time navigation renders. One probe
 *            invocation per browser with its own OK marker; any single
 *            browser failure fails the gate (workspace-fixture results never
 *            substitute for this packed consumer).
 *   preview  the router bin's `start --mode=preview` fails closed with start
 *            guidance (the starter is dynamic, #601); the starter ships no
 *            preview script (owner ruling 2026-10-09)
 *   agent    the agent-workflow break/fix round (#1617, alpha15 A8): a
 *            refused style source is introduced, the packed CLI's #1612
 *            envelope is parsed, the fix is derived from public artifacts
 *            alone, and the repaired build must deliver the authored rule
 *            (packed-agent-round.ts)
 *
 * Every leg asserts over-the-wire output, not just a green exit. Gated in CI
 * via the `consumer:packaged` root task (verify:core task chain).
 */

/**
 * The probe's own Playwright pin, added to the scaffolded starter by this gate.
 *
 * Exported so consumer-packaged-starter.test.ts can anchor it against the root
 * manifest's devDependencies['@playwright/test']: CI installs the browser
 * builds for the ROOT pin, so a root upgrade that leaves this copy behind must
 * fail a gate instead of surfacing as a launch failure at the far end of the
 * release train. check-package-graph.ts reads this same declaration out of the
 * file text (probePlaywrightPinFailures), so no comment above it may restate
 * the declaration's assignment pattern — that text anchor takes the FIRST
 * match in the file.
 */
export const PW_PROBE_PIN = '1.59.1';

import { tmpdir } from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { exerciseServer, runConsumer } from './consumer-packaged-shared.ts';
import { PACKAGE_VERSION } from '../repo/project-constants.ts';
import { preparePackedStarter } from './consumer-packaged-starter-setup.ts';
import { qualifyPackedStarterManifest } from './consumer-packaged-starter-manifest.ts';
import { runPackedStarterBuild } from './consumer-packaged-starter-build.ts';
import { runPackedStarterServerLegs } from './consumer-packaged-starter-legs.ts';

async function main(): Promise<void> {
  const buildOnly = process.argv.includes('--build-only');
  const tmp = await mkdtemp(join(tmpdir(), 'openelement-packaged-starter-'));
  try {
    const setup = await preparePackedStarter(tmp);
    const { starter, generatedDependencies } = await qualifyPackedStarterManifest(
      setup,
      PW_PROBE_PIN,
    );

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
        probes: [['/', 'Rendered before JavaScript arrives']],
      });

      // Lifecycle leg 2 — typecheck: `tsc --noEmit` through the starter's own
      // script.
      const typecheck = await runConsumer('pnpm', ['run', 'typecheck'], starter);
      if (!typecheck.success) {
        throw new Error(`Packed starter typecheck failed:\n${typecheck.output}`);
      }
      console.log(`Packed starter typecheck passed for ${PACKAGE_VERSION}.`);

      // Lifecycle leg 3 — test: the starter's own test script must run green
      // (no test files today; the leg pins the script wiring for when the
      // starter ships real tests).
      const test = await runConsumer('pnpm', ['run', 'test'], starter);
      if (!test.success) throw new Error(`Packed starter test script failed:\n${test.output}`);
      console.log('Packed starter test script passed.');
    }

    await runPackedStarterBuild(starter, generatedDependencies);

    if (buildOnly) {
      console.log(
        `STARTER-BUILD-OK ${PACKAGE_VERSION} (build-only: server/browser/docs legs skipped)`,
      );
      return;
    }
    await runPackedStarterServerLegs({ starter, npmEnv: setup.npmEnv });
  } finally {
    await rm(tmp, { recursive: true }).catch(() => undefined);
  }
}

if (import.meta.main) await main();

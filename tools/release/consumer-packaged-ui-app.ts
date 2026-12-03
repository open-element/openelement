// Module split: this is one leg of the packed-consumer family, owning the full adopter lifecycle (install → dev → build → evidence) for the package-island story whose full-chain breakage no workspace consumer could see — so the lifecycle stays one entry and its cohesive stages live behind it; the boundary is unchanged: the scratch tree it creates outside the repository — six tarballs plus the packed create scaffold, applianced into a packageIslands consumer, with its own overrides carrier rather than a shared one.
/**
 * Packed-artifact UI-appliance consumer walkthrough (#1558 / KR-10, alpha.13
 * I1 10c) — the leg that should have caught KR-10.
 *
 * The starter leg (consumer-packaged-starter.ts) qualifies the canonical
 * scaffold, and the starter consumes NO package islands at all: `packageIslands`
 * — the feature the @openelement/ui README teaches — had no packed consumer
 * anywhere, so its full-chain breakage (dev SSR `Unknown file extension
 * ".css"`, then client build MISSING_EXPORT) stayed invisible while www, a
 * workspace symlink consumer, stayed green. This leg closes that hole with the
 * same observational rule: qualify the PACKED artifact, never the workspace
 * source.
 *
 * It installs the six pack:dry-run tarballs into a scratch consumer OUTSIDE
 * the repository, scaffolds the canonical starter through the packed
 * @openelement/create CLI, appliances it into a package-island consumer —
 * `@openelement/ui` joins package.json, `packageIslands` joins
 * openelement.config.ts, and a prerendered page renders open-button +
 * open-dialog + open-code-block — and then runs the adopter lifecycle (ADR-0161):
 *
 *   install  the appliance's package.json resolves through a real pnpm install
 *            (the scaffold is package-manager neutral: it pins `vite` itself
 *            at the router's own version and carries the scoped pnpm dev-server overrides — the
 *            harness writes its OWN overrides carrier into this scratch tree,
 *            see the pinning block before the install)
 *   dev      the router bin's dev server (`oe dev`) boots; /ui-lab SSR-renders
 *            the three UI hosts with their package sheets as DSD
 *            `<style data-oe-static-styles>` text
 *            (no `Unknown file extension ".css"` — the KR-10(a) detector)
 *   typecheck the starter's own `typecheck` script (tsc --noEmit) against the
 *            packed UI declarations
 *   build    real SSG build; must emit dist/ui-lab/index.html carrying the
 *            component sheets, the package island chunks, and the sheets as
 *            real content-addressed .css assets whose rules are the installed
 *            package's own (Vite's CSS pipeline is the ONE processing path, so
 *            a production build's CSS minifier has run over them) — and the
 *            emitted client JS must contain no component CSS text (the KR-10(b)
 *            detector: without the style-edge intake the build fails at
 *            MISSING_EXPORT; a silent inline would fail the zero-inline scan
 *            instead)
 *   start    the `start` script (the router's `oe` bin) serves the
 *            appliance page over HTTP
 *
 * Gated in CI via the `consumer:packaged` root task, which chains this leg
 * after the starter leg (so the packed-consumer matrix in autoflow-ci.yml
 * covers both without workflow changes).
 *
 * The split modules:
 *   - consumer-packaged-ui-app-sources.ts — the embedded appliance source
 *     texts (utility-widget probe, UI-lab page/route) and their shared facts;
 *   - consumer-packaged-ui-app-appliance.ts — the scratch-tree assembly
 *     (tarballs, packed create scaffold, hermetic installs, config edits) and
 *     the staged utility-widget package;
 *   - consumer-packaged-ui-app-build-assertions.ts — the SSG artifact proof
 *     (attribution, sheets, candidates, DSD link, zero-inline scan);
 *   - consumer-packaged-ui-app-probe-{computed-styles,interactions}.ts — the
 *     embedded Playwright program, split into its two phases and concatenated
 *     byte-identically by runUtilityBrowserMatrix.
 */

import { tmpdir } from 'node:os';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { exerciseServer, runConsumer } from './consumer-packaged-shared.ts';
import { PACKAGE_VERSION } from '../repo/project-constants.ts';
import { assembleUiAppliance } from './consumer-packaged-ui-app-appliance.ts';
import { assertUiLabBuildArtifacts } from './consumer-packaged-ui-app-build-assertions.ts';
import { UI_UTILITY_PROBE_SCRIPT_COMPUTED_STYLES } from './consumer-packaged-ui-app-probe-computed-styles.ts';
import { UI_UTILITY_PROBE_SCRIPT_INTERACTIONS } from './consumer-packaged-ui-app-probe-interactions.ts';

const BUILD_TIMEOUT_MS = 10 * 60_000;
const BROWSER_TIMEOUT_MS = 2 * 60_000;

/** Boot-free runner: the caller already has the start server up at `baseUrl`. */
async function runUtilityBrowserMatrix(starter: string, baseUrl: string): Promise<void> {
  const probePath = join(starter, 'pw-utility-probe.mjs');
  // The probe program is one template literal split at a blank-line boundary
  // into the two phase constants; concatenation reproduces it byte-identically.
  await writeFile(
    probePath,
    UI_UTILITY_PROBE_SCRIPT_COMPUTED_STYLES + UI_UTILITY_PROBE_SCRIPT_INTERACTIONS,
  );
  const failures: string[] = [];
  for (const browserName of ['chromium', 'firefox', 'webkit'] as const) {
    const probe = await runConsumer(process.execPath, [probePath, baseUrl, browserName], starter, {
      timeoutMs: BROWSER_TIMEOUT_MS,
    });
    if (probe.success && probe.output.includes(`UI-UTILITY-OK ${browserName}`)) {
      // Record the measurements themselves, not just the verdict: the A/B rows
      // are the evidence a reviewer reads (computed values + geometry + engine
      // version, per engine).
      for (const line of probe.output.split('\n')) {
        if (line.includes('UI-UTILITY-OK') || line.includes('[rotate-ab:'))
          console.log(line.trim());
      }
      console.log(`PASS utility computed styles / ${browserName} / pass`);
    } else {
      // The probe reports its failures as `[browser] reason | reason | … :: the
      // full measurement`. The tail is a JSON dump that pushed the REASONS out
      // of the previous 2000-character window, so a red run said nothing about
      // what failed. Lead with the reasons; keep the measurement behind them.
      const output = probe.output;
      const marker = `[${browserName}] `;
      const start = output.lastIndexOf(marker);
      const reason = start === -1 ? output.slice(-2000) : output.slice(start, start + 2000);
      failures.push(`utility computed styles / ${browserName} / FAIL:\n${reason}`);
      console.log(`FAIL utility computed styles / ${browserName} / fail`);
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `Packed utility computed-style matrix failed (${failures.length}/3 browsers):\n` +
        failures.join('\n'),
    );
  }
  console.log('Packed utility computed-style matrix passed (chromium+firefox+webkit).');
}

async function main(): Promise<void> {
  const tmp = await mkdtemp(join(tmpdir(), 'openelement-packaged-ui-app-'));
  try {
    const { starter, uiSheet, uiSheetPath } = await assembleUiAppliance(tmp);

    // Lifecycle leg 1 — dev: the packed adapter must boot the real vite dev
    // server (through the starter's `oe dev` script, the router bin's own dev
    // subcommand) and SSR-render the appliance page over HTTP. Without the
    // packageIslands → ssr.noExternal wiring (KR-10(a)) this leg dies with
    // `Unknown file extension ".css"` from Node's ESM loader; without the dev
    // style-edge intake it dies at the `.css` module's default export. The DSD
    // marker proves the component sheets reached the rendered shadow roots.
    await exerciseServer({
      label: 'Packed UI appliance dev server',
      launch: (port) => ({
        command: 'pnpm',
        args: ['run', 'dev', '--port', String(port), '--host', '127.0.0.1', '--strictPort'],
      }),
      cwd: starter,
      probes: [
        ['/', 'Rendered before JavaScript arrives'],
        ['/ui-lab', '<open-button'],
        ['/ui-lab', '<open-dialog'],
        ['/ui-lab', '<open-code-block'],
        ['/ui-lab', 'data-oe-static-styles'],
        // S-C1.3/S-C1.4 contract: a package component's file-backed sheet is
        // served as an EXTERNAL dev resource and declared by a marked link —
        // its authored text is never inlined into the HTML.
        ['/ui-lab', '.openElement/authored-css.'],
      ],
    });

    // Lifecycle leg 2 — typecheck: the appliance's own `tsc --noEmit` against
    // the packed UI declarations.
    const typecheck = await runConsumer('pnpm', ['run', 'typecheck'], starter);
    if (!typecheck.success) {
      throw new Error(`Packed UI appliance typecheck failed:\n${typecheck.output}`);
    }
    console.log(`Packed UI appliance typecheck passed for ${PACKAGE_VERSION}.`);

    // Lifecycle leg 3 — build: the packed adapter must run the real SSG build.
    // This is the KR-10(b) detector: the package island's sheet imports reach
    // the bundler as module edges, and without the style-edge intake the build
    // fails at MISSING_EXPORT (`"default" is not exported by
    // ".../open-button.css"`).
    const build = await runConsumer('pnpm', ['run', 'build'], starter, {
      timeoutMs: BUILD_TIMEOUT_MS,
    });
    if (!build.success) throw new Error(`Packed UI appliance SSG build failed:\n${build.output}`);

    await assertUiLabBuildArtifacts(starter, uiSheet, uiSheetPath);
    console.log(`Packed UI appliance SSG build passed for ${PACKAGE_VERSION}.`);

    // Lifecycle leg 4 — start: serve the built output through the documented
    // local entry (cli/start) and assert the appliance page over HTTP.
    await exerciseServer({
      label: 'Packed UI appliance start server',
      launch: () => ({ command: 'pnpm', args: ['run', 'start'] }),
      cwd: starter,
      probes: [
        ['/', 'Rendered before JavaScript arrives'],
        ['/ui-lab', '<open-button'],
        ['/ui-lab', '/client/assets/'],
        ['/ui-lab', 'data-oe-static-styles'],
      ],
    });
    // Gap B: the same running server feeds the real-engine computed-style matrix.
    await exerciseServer({
      label: 'Packed UI appliance start server (browser matrix)',
      launch: () => ({ command: 'pnpm', args: ['run', 'start'] }),
      cwd: starter,
      probes: [['/ui-lab', '<open-button']],
      afterReady: (baseUrl) => runUtilityBrowserMatrix(starter, baseUrl),
    });
  } finally {
    await rm(tmp, { recursive: true }).catch(() => undefined);
  }
}

if (import.meta.main) await main();

/**
 * @openelement/router/cli/build - CLI: Full Static Build
 *
 * One-command build entry. viteBuild() triggers Phase 1,
 * and closeBundle() in open:build plugin automatically runs Phase 2/3.
 * No orchestrator needed - all three phases run in a single viteBuild() call.
 *
 * Usage:
 *   openelement build  (or: node <this module> — the bin's build subcommand)
 *
 * The machine-readable exit (#1612): `--diagnostics=json` prints one JSON
 * diagnostics report line on stderr, and `--diagnostics-file=<path>` writes
 * the same document to a file — alongside the unchanged human output, only
 * when the build actually produced diagnostics.
 *
 * `--publish-partial` is a PIPELINE-INTERNAL flag (the Site build's Router
 * step): this build is not its pipeline's final public producer, so the
 * publish record it writes is stamped incomplete and every consumer refuses it
 * until that pipeline's final producer re-seals the complete record. A plain
 * `oe build` is a whole pipeline and writes the complete record.
 */

import process from 'node:process';
import { join } from 'node:path';
import { formatError } from '@openelement/element';
import { buildApp } from '../vite/index.ts';
import { formatNativeRouteScanFailure } from '../vite/internal/build-diagnostics.ts';
import { DEFAULT_OUT_DIR } from '../vite/internal/paths.ts';
import {
  invalidatePublishOutput,
  PUBLISH_PARTIAL_ENV_KEY,
} from '../vite/internal/publish-manifest.ts';
import { parseDiagnosticsChannels, writeDiagnosticsExit } from './diagnostics-exit.ts';
import { enforceNodeFloor } from './node-version.ts';

/** The pipeline-internal flag that asks this build to stage a partial record. */
const PUBLISH_PARTIAL_FLAG = '--publish-partial';

/**
 * Run the production build and exit with the build's verdict. Shared by the
 * `openelement build` bin subcommand (cli.ts) and this module's own main
 * block, so both faces behave identically.
 */
export async function runBuildCli(argv: string[] = []): Promise<void> {
  const channels = parseDiagnosticsChannels(argv);
  // The pipeline signal rides the process environment so it reaches the Vite
  // plugin the same way the production NODE_ENV pin does; the ambient value is
  // restored so a programmatic caller cannot leak pipeline state into a build
  // it did not ask to stage.
  const ambientPartial = process.env[PUBLISH_PARTIAL_ENV_KEY];
  const restorePartial = (): void => {
    if (ambientPartial === undefined) delete process.env[PUBLISH_PARTIAL_ENV_KEY];
    else process.env[PUBLISH_PARTIAL_ENV_KEY] = ambientPartial;
  };
  if (argv.includes(PUBLISH_PARTIAL_FLAG)) process.env[PUBLISH_PARTIAL_ENV_KEY] = '1';
  // `open:build` invalidates the publish record at buildStart — a point a
  // config-load or plugin `config` hook failure never reaches. Drop the
  // previous record at the CLI boundary too: a failed rebuild must never leave
  // the last complete snapshot publishable. buildStart re-invalidates the
  // resolved root/outDir once the config is known.
  invalidatePublishOutput(join(process.cwd(), DEFAULT_OUT_DIR));
  try {
    await buildApp();
    restorePartial();
    writeDiagnosticsExit(channels, undefined);
    process.exit(0);
  } catch (error) {
    restorePartial();
    const routeScanFailure = formatNativeRouteScanFailure(error);
    if (routeScanFailure) {
      console.error(`Build failed: ${routeScanFailure}`);
    } else {
      console.error(
        `Build failed: ${
          error instanceof Error ? (error.stack ?? formatError(error)) : formatError(error)
        }`,
      );
      if (error instanceof Error && error.cause) console.error('Caused by:', error.cause);
    }
    writeDiagnosticsExit(channels, error);
    process.exit(1);
  }
}

// The Node floor is checked before the `import.meta.main` dispatch below: on
// Node < 24.2 that flag is `undefined`, so an ungated packed entry would exit 0
// having done nothing at all.
enforceNodeFloor();

if (import.meta.main) {
  await runBuildCli(process.argv.slice(2));
}

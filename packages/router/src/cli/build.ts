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
 */

import process from 'node:process';
import { formatError } from '@openelement/element';
import { buildApp } from '../vite/index.ts';
import { formatNativeRouteScanFailure } from '../vite/internal/build-diagnostics.ts';
import { parseDiagnosticsChannels, writeDiagnosticsExit } from './diagnostics-exit.ts';
import { enforceNodeFloor } from './node-version.ts';

/**
 * Run the production build and exit with the build's verdict. Shared by the
 * `openelement build` bin subcommand (cli.ts) and this module's own main
 * block, so both faces behave identically.
 */
export async function runBuildCli(argv: string[] = []): Promise<void> {
  const channels = parseDiagnosticsChannels(argv);
  try {
    await buildApp();
    writeDiagnosticsExit(channels, undefined);
    process.exit(0);
  } catch (error) {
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

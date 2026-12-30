import { isMainModule } from './is-main-module.ts';
/**
 * OpenElement CLI (`openelement build` / `oe build`): Full Static Build
 *
 * One-command build entry. Calls `buildApp()` (Vite 8 `createBuilder` +
 * `build-pipeline.ts`) to run Phase 1 (route/island scan) → Phase 2 (client
 * island bundles) → Phase 3 (SSR bundle + SSG prerender) explicitly.
 *
 * Usage:
 *   openelement build  (or: oe build — the package bin's build subcommand)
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
import { formatError } from '@openelement/protocol/errors';
import { buildApp } from '../vite/build-app.ts';
import { formatNativeBuildFailure } from '../vite/internal/failure-diagnostics.ts';
import {
  PUBLISH_PARTIAL_ENV_KEY,
  revokePreviousPublishOutput,
} from '../vite/internal/publish-manifest.ts';
import { publishCliInvocation } from '../vite/internal/publish-invocation.ts';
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
  try {
    // Config loading can fail before buildStart knows the current output.
    // Invalidate the earlier invocation's record before running any config.
    const project = process.cwd();
    revokePreviousPublishOutput(project);
    await buildApp({ plugins: [publishCliInvocation(project)] });
    restorePartial();
    writeDiagnosticsExit(channels, undefined);
    process.exit(0);
  } catch (error) {
    restorePartial();
    const nativeFailure = formatNativeBuildFailure(error);
    if (nativeFailure) {
      console.error(`Build failed: ${nativeFailure}`);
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

enforceNodeFloor();

if (isMainModule(import.meta)) {
  await runBuildCli(process.argv.slice(2));
}

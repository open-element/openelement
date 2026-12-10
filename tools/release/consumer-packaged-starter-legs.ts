/** Start, browser, preview refusal and diagnostic wire checks for the packed starter. */

import { join } from 'node:path';
import {
  assertConsumerDoesNotResolveIntoRepository,
  exerciseServer,
  runConsumer,
} from './consumer-packaged-shared.ts';
import { qualifyPackedDiagnosticsCompatibility } from './packed-diagnostics-compat.ts';
import { NPM_INSTALL_TIMEOUT_MS } from './consumer-packaged-starter-constants.ts';
import { runStarterBrowserMatrix } from './consumer-packaged-starter-browser.ts';

/** Inputs the legs need from the earlier phases. */
export interface PackedStarterLegsInput {
  starter: string;
  consumerRoot: string;
  npmEnv: Record<string, string>;
}

/** See the file header; runs the remaining starter lifecycle legs. */
export async function runPackedStarterServerLegs(input: PackedStarterLegsInput): Promise<void> {
  const { starter, consumerRoot, npmEnv } = input;
  const serveProbes = [
    ['/', 'Rendered before JavaScript arrives'],
    ['/about', 'Static first, interactive where it counts'],
    ['/api/ping', '"pong":true'],
  ] as const;
  await exerciseServer({
    label: 'Packed starter start server',
    launch: () => ({ command: 'pnpm', args: ['run', 'start'] }),
    cwd: starter,
    probes: serveProbes,
    afterReady: (baseUrl) => runStarterBrowserMatrix(starter, baseUrl),
  });
  // Lifecycle leg 7 — preview, through the router bin the starter's scripts
  // call: the starter ships a request-time route, so preview is a fail-closed
  // refusal that points at `start` (#601). A silent static-only preview would
  // be wrong, and the starter no longer offers a preview script at all.
  // Invoked through `npm exec` like the packed create bin above, so the shim
  // resolves on every host (a raw `node_modules/.bin/openelement` path has no
  // `.cmd` form on Windows).
  const preview = await runConsumer(
    'npm',
    ['exec', 'openelement', '--', 'start', '--mode=preview'],
    starter,
    { timeoutMs: NPM_INSTALL_TIMEOUT_MS, env: npmEnv },
  );
  if (
    preview.success ||
    !preview.output.includes('request-time routes') ||
    !preview.output.includes('Use: oe start')
  ) {
    throw new Error(
      `Packed router bin preview must fail closed with start guidance for a dynamic app:\n${preview.output}`,
    );
  }
  console.log('Packed router bin preview fail-closed guidance passed.');

  await assertConsumerDoesNotResolveIntoRepository(
    join(starter, 'node_modules'),
    'Packed consumer',
  );
  await qualifyPackedDiagnosticsCompatibility(starter, consumerRoot);
}

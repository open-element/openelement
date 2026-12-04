/**
 * consumer-packaged-starter-legs.ts — the server, browser, preview and
 * agent-workflow legs of the packed-artifact starter consumer walkthrough
 * (tools/release/consumer-packaged-starter.ts).
 *
 * Start serves the static, request-time and API routes over HTTP; the packed
 * three-browser matrix proves the starter island hydrates in place; preview
 * fails closed with start guidance for the dynamic app; and the agent-workflow
 * break/fix round rides the same gate (packed-agent-round.ts), running last
 * because it rewrites app files.
 */

import { type Server } from 'node:http';
import { join } from 'node:path';
import {
  assertConsumerDoesNotResolveIntoRepository,
  exerciseServer,
  runConsumer,
} from './consumer-packaged-shared.ts';
import { runAgentWorkflowRound } from './packed-agent-round.ts';
import { qualifyPackedDiagnosticsCompatibility } from './packed-diagnostics-compat.ts';
import { NPM_INSTALL_TIMEOUT_MS, BUILD_TIMEOUT_MS } from './consumer-packaged-starter-constants.ts';
import {
  buildCandidateDocsSite,
  runStarterBrowserMatrix,
  serveDocsMirror,
} from './consumer-packaged-starter-browser.ts';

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
  });
  // Lifecycle leg 6 — browser: packed three-browser matrix over cli/start.
  // #1425 root cause: the packed `@openelement/element` manifest declared
  // `sideEffects: false` while the default entry installs the compiled claim
  // executor through an import-time seam, so the consumer's own client build
  // tree-shook the install away and every island threw instead of hydrating.
  // The declaration now names both the entry and the installer
  // (tools/release/npm-manifest.ts, guarded by tools/release#pack-surface:check);
  // this leg is unconditionally required, and fails the gate on any browser.
  await runStarterBrowserMatrix(starter);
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

  // Lifecycle leg 8 — the agent workflow (#1617, alpha15 A8): the packed
  // starter is broken with a documented failure class, the packed build CLI's
  // #1612 envelope is parsed, the fix is derived from public artifacts alone
  // (the diagnostic's own recipe + the public error reference), and the
  // repaired app must build clean AND deliver the authored rule. The round
  // rides this gate (no new CI lane) and runs LAST: it rewrites app files.
  //
  // The closed-world assertion is re-stated immediately before the round:
  // everything the round reads is the installed app, the build's own output,
  // or the public docs origin — never this checkout. The docs lookup is the
  // round's only network input: an unreachable origin fails labelled
  // "docs origin unreachable (external)" (an availability failure, not a
  // candidate defect), while a reachable page missing the code fails as a
  // candidate defect and is never skipped.
  await assertConsumerDoesNotResolveIntoRepository(
    join(starter, 'node_modules'),
    'Packed consumer',
  );
  await qualifyPackedDiagnosticsCompatibility(starter, consumerRoot);
  // The docs origin: the candidate's own docs build by default (served on
  // loopback), or the explicit env override for a staged/mirrored origin.
  const docsEnv = process.env.OPENELEMENT_AGENT_DOCS_ORIGIN;
  let docsOrigin = docsEnv;
  let docsServer: Server | undefined;
  if (docsOrigin === undefined) {
    const dist = await buildCandidateDocsSite();
    const mirror = await serveDocsMirror(dist);
    docsServer = mirror.server;
    docsOrigin = mirror.origin;
    console.log(
      `Agent-workflow docs mirror: serving the candidate's own docs build at ${docsOrigin}`,
    );
  }
  let agentRound;
  try {
    agentRound = await runAgentWorkflowRound({
      appDir: starter,
      run: (command, args, label) => {
        console.log(`Agent-workflow round: ${label}`);
        return runConsumer(command, [...args], starter, {
          timeoutMs: BUILD_TIMEOUT_MS,
          env: npmEnv,
        });
      },
      docsOrigin,
      docsWhenUnreachable: process.env.OPENELEMENT_AGENT_ROUND_OFFLINE === '1' ? 'skip' : 'fail',
    });
  } finally {
    if (docsServer !== undefined) docsServer.close();
  }
  console.log(
    `Packed agent-workflow round passed: ${agentRound.failureCode} surfaced through the ` +
      `envelope, the fix was derived from public artifacts, docs=${agentRound.docs.status}` +
      `${agentRound.docs.url === undefined ? '' : ` (${agentRound.docs.url})`}, the repaired ` +
      `build is clean and the authored rule reached ${agentRound.deliveredRule}.`,
  );
}

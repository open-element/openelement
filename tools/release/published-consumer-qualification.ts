#!/usr/bin/env node
/**
 * Qualify the published starter and runtime from clean temporary directories.
 * The JSON report records the commands that ran and the registry and CDN
 * verdicts, including when qualification fails. The separate
 * `--prepublish-alias` probe exercises the packed initializer offline.
 */

export {
  type GateDecision,
  type GateVerdict,
  type ReleaseAdmissionPolicy,
  admitsRelease,
  fail,
  pass,
  releaseGateExitCode,
  skipAllowed,
  unknown,
} from './published-consumer-gate.ts';
export {
  type QualificationMode,
  type QualificationOptions,
  nodeConsumerManifest,
  parseQualificationOptions,
} from './published-consumer-options.ts';
export {
  type CreateAliasProbeEvidence,
  type CreateAliasProbeOptions,
  probeCreateInitializerAlias,
} from './published-consumer-create-alias.ts';
export {
  type ReleaseLineStarterContract,
  assertPackageManagerNeutralManifest,
  assertStarterIsPackageManagerNeutral,
  releaseLineStarterContract,
} from './published-consumer-release-line.ts';
export {
  NODE_ELEMENT_SMOKE_SOURCE,
  NODE_RUNTIME_SMOKE_SOURCE,
  VITE_SMOKE_SOURCE,
} from './published-consumer-runtime.ts';
export {
  type RegistryFetcher,
  type RegistryFetchResponse,
  cdnAvailabilityDecision,
  classifyRegistryResponse,
  npmAvailabilityDecision,
} from './published-consumer-registry.ts';

import { prepublishAliasMain } from './published-consumer-create-alias.ts';
import { qualificationMain } from './published-consumer-qualification-runner.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--prepublish-alias')) {
    await prepublishAliasMain(args);
    return;
  }
  await qualificationMain(args);
}

if (import.meta.main) await main();

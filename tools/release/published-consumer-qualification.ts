#!/usr/bin/env node
// Module split: the portable JSON report and the release-gate verdict contract are shared by the entry surfaces (qualification matrix, --smoke, --prepublish-alias), so the contract stays one entry with cohesive stage modules behind it; the boundary is unchanged: network posture per surface — registry-only smoke, offline alias probe from packed tarballs, and CI entering the matrix with a report that uploads even when a platform-specific command fails.
/**
 * Published-consumer qualification, release-gate verdicts, and post-publish
 * consumer smoke — one tool, two entry surfaces.
 *
 * 1. Qualification matrix (default): exercises the currently published
 *    support distribution from a clean temporary directory. The JSON report
 *    is deliberately portable: CI uploads it even if a platform-specific
 *    command fails, so adopters get the environment and the exact failed
 *    command rather than a truncated Actions log alone. CI enters with
 *    `node tools/release/published-consumer-qualification.ts`.
 *
 * 2. Consumer smoke (`--smoke`): post-publish npm smoke test. Creates
 *    temporary consumer projects and verifies @openelement/element can be
 *    consumed from npm on Node (core imports and the router/vite build
 *    entry). Also checks the exact-version starter through BOTH documented
 *    bootstrap surfaces — `npm exec <bin>` and the real
 *    `npm create @openelement@<version>` initializer alias (registry-only by
 *    design, so it only runs where the network and the published version
 *    exist) — and on request the jsDelivr CDN browser-safe export and the
 *    Nitro build output.
 *
 * 3. Pre-publish alias probe (`--prepublish-alias`): offline coverage of the
 *    documented `npm create @openelement` bootstrap from the local packed
 *    tarball (see the section below). It proves what CAN be proven before the
 *    version exists on the registry, and names what cannot.
 *
 * This module also owns the canonical release-gate verdict contract (#1216,
 * A10.8; umbrella #1155; ADR-0151). A release
 * gate is production code. Ad-hoc boolean results collapse confirmed failure
 * and infrastructure uncertainty into the same value, which is how
 * `catch { return false }` once turned a registry outage into a silently
 * passing post-publish gate (H6). The smoke's availability probes use the
 * verdict contract and fail closed: only a CONFIRMED registry 200 whose
 * payload confirms the exact version admits the release; a confirmed 404 is
 * FAIL; timeout, DNS/network failure, 5xx and malformed responses are
 * UNKNOWN — all non-PASS verdicts exit non-zero. There is no skip path:
 * infra uncertainty can never green a release.
 *
 * The split modules:
 *   - published-consumer-gate.ts — the verdict contract and admission rule;
 *   - published-consumer-options.ts — matrix CLI options, report model,
 *     runtime-mode node-consumer manifest;
 *   - published-consumer-qualification-runner.ts — the qualification matrix;
 *   - published-consumer-create-alias.ts — the offline initializer-alias
 *     probe;
 *   - published-consumer-release-line.ts — the release-line vite pin and the
 *     package-manager-neutrality guards;
 *   - published-consumer-smoke.ts — the post-publish consumer/exact-version
 *     smokes;
 *   - published-consumer-registry.ts — the npm/jsDelivr availability probes;
 *   - published-consumer-smoke-main.ts — the --smoke phase order and the
 *     optional jsDelivr/Nitro smokes.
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
  type ReleaseLineVitePin,
  assertPackageManagerNeutralManifest,
  assertStarterIsPackageManagerNeutral,
  assertStarterShipsNoWorkspaceFile,
  releaseLineVitePin,
} from './published-consumer-release-line.ts';
export {
  type ConsumerSmokeOptions,
  NODE_ELEMENT_SMOKE_SOURCE,
  NODE_RUNTIME_SMOKE_SOURCE,
  VITE_SMOKE_SOURCE,
  parseConsumerSmokeOptions,
} from './published-consumer-smoke.ts';
export {
  type RegistryFetcher,
  type RegistryFetchResponse,
  cdnAvailabilityDecision,
  classifyCdnResponse,
  classifyRegistryResponse,
  npmAvailabilityDecision,
} from './published-consumer-registry.ts';

import { consumerSmokeMain } from './published-consumer-smoke-main.ts';
import { prepublishAliasMain } from './published-consumer-create-alias.ts';
import { qualificationMain } from './published-consumer-qualification-runner.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--smoke')) {
    await consumerSmokeMain(args);
    return;
  }
  if (args.includes('--prepublish-alias')) {
    await prepublishAliasMain(args);
    return;
  }
  await qualificationMain();
}

if (import.meta.main) await main();

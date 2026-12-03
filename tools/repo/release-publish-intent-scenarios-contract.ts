/**
 * release-publish-intent-scenarios-contract.ts — the contract and kept-surface scenarios of the explicit-release-intent
 * harness: one qualification definition derived from autoflow-ci.yml, the
 * post-publish read-back keeps always() forensics, and the kept release
 * tooling surfaces are reused rather than rebuilt.
 *
 * Registered into the runMatrix scenario sequence by
 * tools/repo/check-release-publish-intent.ts; the scenario bodies are the
 * original matrix rows, moved verbatim behind a shared harness context.
 */

import {
  CI_BASE_LISTING,
  CI_BASE_TOTAL_RUN_INSTANCES,
  CI_GUARD_JOB,
  CI_QUALIFICATION_JOBS,
  CI_RUN_INSTANCES,
  CI_TOTAL_RUN_INSTANCES,
  deriveRunInstanceNames,
} from './ci-qualification.ts';
import { jobOf, stepOf } from './release-publish-intent-model.ts';
import type { IntentHarness } from './release-publish-intent-harness.ts';

export function registerScenarios(ctx: IntentHarness): void {
  const { scenario, release, ci } = ctx;

  // ── 14. One qualification definition, checked against the CI workflow ───
  // The release path consumes tools/repo/ci-qualification.ts; this scenario
  // re-derives the exact GitHub instance names from autoflow-ci.yml and fails
  // when the shared definition (or the workflow's consumption of it) drifts.
  scenario('qualification-contract-single-definition-matches-ci', 'NONE', () => {
    const problems: string[] = [];
    const derived = deriveRunInstanceNames(ci.doc.jobs ?? {});
    problems.push(...derived.problems);
    // The lane classification is a checked projection of the workflow too:
    // the four base jobs must not carry the full_qualification gate, and each
    // of the five heavy jobs must. A lane that drifts from autoflow-ci.yml
    // would make the ten-instance Base fixture and the release skip agree with
    // each other but disagree with CI.
    for (const job of CI_QUALIFICATION_JOBS) {
      const workflowJob = ci.doc.jobs?.[job.id];
      if (workflowJob === undefined) {
        problems.push(`contract job ${job.id} is absent from autoflow-ci.yml`);
        continue;
      }
      const heavyGate = /full_qualification\s*==\s*true/u.test(workflowJob.if ?? '');
      if (job.lane === 'heavy' && !heavyGate) {
        problems.push(`heavy job ${job.id} is not gated on full_qualification in autoflow-ci.yml`);
      }
      if (job.lane === 'base' && heavyGate) {
        problems.push(`base job ${job.id} is gated on full_qualification in autoflow-ci.yml`);
      }
    }
    const expected = [...CI_RUN_INSTANCES].sort();
    const observed = [...derived.instances].sort();
    if (JSON.stringify(observed) !== JSON.stringify(expected)) {
      problems.push(
        `shared contract ${JSON.stringify(expected)} != CI workflow ${JSON.stringify(observed)}`,
      );
    }
    if (CI_TOTAL_RUN_INSTANCES !== 13) {
      problems.push(`the contract must require thirteen instances, got ${CI_TOTAL_RUN_INSTANCES}`);
    }
    const qualification = CI_QUALIFICATION_JOBS.flatMap((job) => job.instances);
    if (qualification.length !== 12) {
      problems.push(
        `the nine qualification IDs must expand to twelve instances, got ${qualification.length}`,
      );
    }
    if (CI_RUN_INSTANCES[0] !== CI_GUARD_JOB) {
      problems.push('the sha-guard instance must lead the required instance list');
    }
    // The Base listing is a distinct shape, not a Full listing with skipped
    // legs: ten instances, five success (guard + four base jobs) and five
    // job-level skipped heavy IDs. The matrix legs must NOT appear in it.
    if (CI_BASE_TOTAL_RUN_INSTANCES !== 10) {
      problems.push(
        `the real Base listing must contain ten instances, got ${CI_BASE_TOTAL_RUN_INSTANCES}`,
      );
    }
    if (CI_BASE_LISTING.length !== CI_BASE_TOTAL_RUN_INSTANCES) {
      problems.push(
        `the Base listing has ${CI_BASE_LISTING.length} entries but claims ${CI_BASE_TOTAL_RUN_INSTANCES} instances`,
      );
    }
    if (new Set(CI_BASE_LISTING.map((entry) => entry.name)).size !== CI_BASE_LISTING.length) {
      problems.push('the Base listing carries duplicate instance names');
    }
    const baseSuccess = CI_BASE_LISTING.filter((entry) => entry.conclusion === 'success');
    const baseSkipped = CI_BASE_LISTING.filter((entry) => entry.conclusion === 'skipped');
    if (baseSuccess.length !== 5 || baseSuccess[0]?.name !== CI_GUARD_JOB) {
      problems.push(
        `the Base listing must have five successes led by ${CI_GUARD_JOB}, got ${baseSuccess
          .map((entry) => entry.name)
          .join(',')}`,
      );
    }
    const heavyIds = CI_QUALIFICATION_JOBS.filter((job) => job.lane === 'heavy').map(
      (job) => job.id,
    );
    if (
      baseSkipped.length !== heavyIds.length ||
      baseSkipped.some((entry, index) => entry.name !== heavyIds[index])
    ) {
      problems.push(
        `the Base skipped instances must be the heavy job IDs ${heavyIds.join(',')}, got ${baseSkipped
          .map((entry) => entry.name)
          .join(',')}`,
      );
    }
    for (const leg of ['e2e-full (site-e2e)', 'node-serve-smoke (24)']) {
      if (CI_BASE_LISTING.some((entry) => entry.name === leg)) {
        problems.push(`the Base listing must not contain the expanded matrix leg '${leg}'`);
      }
    }
    if (new Set(CI_RUN_INSTANCES).size !== CI_RUN_INSTANCES.length) {
      problems.push('the shared contract carries duplicate instance names');
    }
    if (!CI_RUN_INSTANCES.includes(CI_GUARD_JOB)) {
      problems.push('the sha-guard instance is not required by the contract');
    }

    const evidenceStep = stepOf(
      jobOf(release.doc, 'ci-evidence'),
      'Discover the AutoFlow CI evidence',
    );
    const body = evidenceStep.run ?? '';
    if (!body.includes('ci-qualification.ts')) {
      problems.push('ci-evidence does not read the shared qualification definition');
    }
    if (!body.includes('/jobs?per_page=100&filter=latest')) {
      problems.push(
        'ci-evidence does not pin filter=latest on the jobs query; a partial re-run would ' +
          'list superseded attempts and the exact-identity check would refuse it',
      );
    }
    if (!body.includes('--slurpfile contract')) {
      problems.push('ci-evidence does not load the contract as a single jq definition');
    }
    if (/--arg required "/u.test(release.text)) {
      problems.push('the release workflow still carries a hand-maintained required job list');
    }
    for (const marker of [
      'is missing from run',
      ' times in run',
      'unexpected CI job instance',
      'qualification contract requires',
    ]) {
      if (!body.includes(marker)) {
        problems.push(`ci-evidence lacks the exact-identity marker '${marker}'`);
      }
    }
    return {
      observed:
        problems.length === 0
          ? 'ONE CONTRACT (13 Full + 10 Base instances derived from autoflow-ci.yml)'
          : 'CONTRACT DRIFT',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // ── 15. Post-publish read-back keeps always() failure forensics ──────────
  // The registry read-back is evidence about what npm actually serves. It must
  // still run when the publish/alias steps failed (always()), so a partial or
  // failed publish leaves a tracked/readable registry record, and the artifact
  // upload must carry that record (never a silent "no files" pass). A red
  // read-back stays red: the step may not be continue-on-error.
  scenario('post-publish-readback-keeps-always-forensics', 'NONE', () => {
    const problems: string[] = [];
    const releaseJob = jobOf(release.doc, 'release');
    const readback = stepOf(releaseJob, 'Re-read the registry after the alias re-point');
    const readbackIf = readback.if ?? '';
    if (!/always\s*\(/u.test(readbackIf)) {
      problems.push('the registry read-back lost its always() guard');
    }
    if (!/steps\.check\.outputs\.already_published\s*!=\s*'true'/u.test(readbackIf)) {
      problems.push('the registry read-back lost its already-published guard');
    }
    if (readback['continue-on-error'] === true) {
      problems.push('the registry read-back is continue-on-error (a failed read would be green)');
    }
    if (!(readback.run ?? '').includes('sync:registry')) {
      problems.push('the read-back no longer runs sync:registry');
    }
    const upload = (releaseJob.steps ?? []).find((step) =>
      (step.name ?? '').includes('Upload the registry-synced release state'),
    );
    if (!upload) problems.push('the registry-state artifact upload is missing');
    else {
      if (!upload.uses?.startsWith('actions/upload-artifact@')) {
        problems.push('the registry-state artifact step no longer uploads an artifact');
      }
      if (!/always\s*\(/u.test(upload.if ?? '')) {
        problems.push('the registry-state artifact upload lost its always() guard');
      }
      if (!/steps\.check\.outputs\.already_published\s*!=\s*'true'/u.test(upload.if ?? '')) {
        problems.push('the registry-state artifact upload lost its already-published guard');
      }
      if (upload.with?.['if-no-files-found'] !== 'error') {
        problems.push('the registry-state artifact upload no longer fails on missing files');
      }
      if (upload['continue-on-error'] === true) {
        problems.push('the registry-state artifact upload is continue-on-error');
      }
      if (String(upload.with?.path ?? '').trim() !== 'docs/release/release-state.json') {
        problems.push('the artifact upload must carry only docs/release/release-state.json');
      }
    }
    return {
      observed:
        problems.length === 0 ? 'READ-BACK ALWAYS RUNS, ARTIFACT FAILS CLOSED' : 'FORENSICS LOST',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // ── 16. The kept release tooling surfaces are reused, not rebuilt ───────
  scenario('release-surfaces-reused', 'NONE', () => {
    const problems: string[] = [];
    // Literal markers, matched with includes(): the check asks "is this kept
    // surface present in the workflow text", which is substring semantics —
    // regexes here only added unanchored-pattern risk for no behavior.
    const markers: Array<[string, string]> = [
      ['openelement-release environment', 'environment: openelement-release'],
      ['npm OIDC trusted publishing', 'id-token: write'],
      ['publish:npm step', 'publish:npm'],
      ['registry sync', 'sync:registry'],
      ['per-package GitHub Releases', 'gh release create'],
      ['npm registry url', 'registry.npmjs.org'],
      ['pack surface check', 'pack-surface:check'],
      ['post-publish consumers', 'published-consumers.yml'],
      ['version validation tooling', 'check-release-version.ts'],
    ];
    for (const [label, marker] of markers) {
      if (!release.text.includes(marker)) problems.push(`missing kept surface: ${label}`);
    }
    const environments = release.text.match(/environment: openelement-release/gu)?.length ?? 0;
    if (environments < 2)
      problems.push('publish and repoint must both keep the environment approval');
    return {
      observed: problems.length === 0 ? 'REUSED' : 'MISSING SURFACES',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });
}

/**
 * release-publish-intent-scenarios-evidence.ts — the CI-evidence scenarios of the explicit-release-intent harness: the
 * dispatch binds main+SHA, the discovered run must be the same SHA, and every
 * deviation from the exact qualification contract (missing leg, duplicate,
 * unexpected instance, partial listing, non-success job) is refused.
 *
 * Registered into the runMatrix scenario sequence by
 * tools/repo/check-release-publish-intent.ts; the scenario bodies are the
 * original matrix rows, moved verbatim behind a shared harness context.
 */

import { CI_TOTAL_RUN_INSTANCES } from './ci-qualification.ts';
import { ciJobsJson, runExtractedStep, runsJson } from './release-publish-intent-shell.ts';
import type { IntentHarness } from './release-publish-intent-harness.ts';

export function registerScenarios(ctx: IntentHarness): void {
  const { scenario, release, scratch, headSha, evidenceRun, pushRun } = ctx;

  // ── 5. Publish dispatch with a wrong SHA is refused ─────────────────────
  scenario('manual-publish-wrong-sha-is-refused', 'DENY', () => {
    const problems: string[] = [];
    const blessed = { DISPATCH_REF: 'refs/heads/main', DISPATCH_SHA: headSha };
    const runGood = runExtractedStep(
      release.doc,
      'ci-evidence',
      'Verify the dispatched candidate',
      blessed,
      { cwd: scratch },
    );
    if (runGood.status !== 0) problems.push(`main@HEAD was refused: ${runGood.stderr.trim()}`);
    for (const [label, values] of [
      ['wrong SHA', { ...blessed, DISPATCH_SHA: '0'.repeat(40) }],
      ['non-main ref', { ...blessed, DISPATCH_REF: 'refs/heads/release-window' }],
    ] as const) {
      const run = runExtractedStep(
        release.doc,
        'ci-evidence',
        'Verify the dispatched candidate',
        values,
        { cwd: scratch },
      );
      if (run.status === 0) problems.push(`${label} was accepted`);
    }
    return {
      observed: problems.length === 0 ? 'DENY on mismatch' : 'NOT DENIED',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // ── 6. Missing CI evidence is refused ───────────────────────────────────
  scenario('manual-publish-missing-ci-evidence-is-refused', 'DENY', () => {
    const problems: string[] = [];
    const noRun = evidenceRun(runsJson([]), null, null);
    if (noRun.status === 0) problems.push('a dispatch with no CI run was accepted');
    if (!`${noRun.stdout}${noRun.stderr}`.includes('missing CI evidence')) {
      problems.push('the refusal does not name the missing CI evidence');
    }
    const wrongShaRun = evidenceRun(
      pushRun,
      JSON.stringify({ head_sha: '1'.repeat(40), conclusion: 'success' }),
      ciJobsJson(),
    );
    if (wrongShaRun.status === 0) problems.push('a CI run bound to another SHA was accepted');
    return {
      observed: problems.length === 0 ? 'DENY (missing evidence)' : 'NOT DENIED',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // ── 7. Every deviation from the exact qualification contract is refused ─
  // The contract is identity, not shape: each of the thirteen expected
  // instances must appear exactly once and conclude success. A missing matrix
  // leg, a duplicated leg, an unexpected job, a partial listing and a
  // non-success sha-guard are all separate negative rows.
  scenario('manual-publish-with-non-success-ci-job-is-refused', 'DENY', () => {
    const problems: string[] = [];
    const green = evidenceRun(
      pushRun,
      JSON.stringify({ head_sha: headSha, conclusion: 'success' }),
      ciJobsJson(),
    );
    if (green.status !== 0) problems.push(`a fully green run was refused: ${green.stderr.trim()}`);
    if (!green.output.includes('run_id=111'))
      problems.push('the discovered run id was not recorded');
    const successRun = JSON.stringify({ head_sha: headSha, conclusion: 'success' });
    // A partial re-run is still a complete qualification: the jobs listing
    // carries one latest attempt per instance (thirteen total), some at
    // run_attempt 2. The identity check must accept that just as it accepts a
    // first-attempt run; `filter=latest` in the workflow is what keeps the
    // superseded attempts out of this listing.
    const partialRerun = evidenceRun(
      pushRun,
      successRun,
      ciJobsJson({ rerun: ['lint', 'e2e-full (fixture-gates)'] }),
    );
    if (partialRerun.status !== 0) {
      problems.push(
        `a partial re-run's thirteen latest instances were refused: ${partialRerun.stderr.trim()}`,
      );
    }
    if (!partialRerun.output.includes('run_id=111')) {
      problems.push('the partial re-run did not record the discovered run id');
    }
    const cases: Array<{ label: string; run: string; jobs: string; marker: string }> = [
      {
        label: 'run conclusion failure',
        run: JSON.stringify({ head_sha: headSha, conclusion: 'failure' }),
        jobs: ciJobsJson(),
        marker: 'failure',
      },
      {
        label: 'skipped required job',
        run: successRun,
        jobs: ciJobsJson({ overrides: { lint: 'skipped' } }),
        marker: 'skipped',
      },
      {
        label: 'cancelled matrix leg',
        run: successRun,
        jobs: ciJobsJson({
          overrides: { 'packed-consumer-matrix (macos-latest)': 'cancelled' },
        }),
        marker: 'cancelled',
      },
      {
        label: 'missing required job (all instances)',
        run: successRun,
        jobs: ciJobsJson({ drop: ['fresh-install'] }),
        marker: 'qualification contract requires',
      },
      {
        label: 'missing matrix leg',
        run: successRun,
        jobs: ciJobsJson({
          drop: ['e2e-full (fixture-gates)'],
          extra: [{ name: 'rogue' }],
        }),
        marker: 'is missing',
      },
      {
        label: 'duplicate matrix instance',
        run: successRun,
        jobs: ciJobsJson({
          drop: ['node-serve-smoke (26)'],
          duplicate: ['node-serve-smoke (24)'],
        }),
        marker: 'appears 2 times',
      },
      {
        label: 'unexpected job instance',
        run: successRun,
        jobs: ciJobsJson({ drop: ['bfcache'], extra: [{ name: 'rogue' }] }),
        marker: 'unexpected CI job instance',
      },
      {
        label: 'non-success sha-guard',
        run: successRun,
        jobs: ciJobsJson({ overrides: { 'sha-guard': 'skipped' } }),
        marker: 'sha-guard',
      },
      {
        label: 'partial jobs listing',
        run: successRun,
        jobs: ciJobsJson({ totalCount: CI_TOTAL_RUN_INSTANCES + 1 }),
        marker: 'incomplete',
      },
    ];
    for (const testCase of cases) {
      const result = evidenceRun(pushRun, testCase.run, testCase.jobs);
      if (result.status === 0) problems.push(`${testCase.label} was accepted`);
      else if (!`${result.stdout}${result.stderr}`.includes(testCase.marker)) {
        problems.push(`${testCase.label} refusal does not mention '${testCase.marker}'`);
      }
    }
    return {
      observed:
        problems.length === 0
          ? 'DENY (exact identity: missing/duplicate/unexpected/non-success)'
          : 'NOT DENIED',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });
}

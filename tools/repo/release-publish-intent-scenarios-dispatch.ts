/**
 * release-publish-intent-scenarios-dispatch.ts — the publish-dispatch scenarios of the explicit-release-intent harness: a
 * real Base listing is skipped as non-evidence, a complete Full listing is
 * eligible (also when a newer Base dispatch exists and a newer failed attempt
 * exists), and the release gate must be green before publishing.
 *
 * Registered into the runMatrix scenario sequence by
 * tools/repo/check-release-publish-intent.test.ts; the scenario bodies are the
 * original matrix rows, moved verbatim behind a shared harness context.
 */

import { evaluateCondition, evaluateJob, jobOf, stepOf } from './release-publish-intent-model.ts';
import { ciJobsJson, runsJson, type ShellRun } from './release-publish-intent-shell.ts';
import type { IntentHarness } from './release-publish-intent-harness.ts';

export function registerScenarios(ctx: IntentHarness): void {
  const {
    scenario,
    release,
    headSha,
    evidenceRun,
    baseJobsJson,
    baseDispatchJobs,
    expandedHeavySkippedJobs,
  } = ctx;

  // ── 7b. W4b dispatch evidence: the REAL Base listing is skipped, Full is
  // accepted ────────────────────────────────────────────────────────────────
  // A real Base run lists TEN instances (guard + four base jobs success, five
  // heavy job IDs skipped because a skipped job never expands its matrix) and
  // is run-level green. Neither the run conclusion nor "every non-success is
  // skipped" can carry the proof: the candidate selector must skip that exact
  // shape with a notice and keep probing, while a wrong-SHA dispatch, a
  // malformed listing, or a newer failed Full attempt refuses instead.
  scenario('manual-publish-base-dispatch-is-refused', 'DENY', () => {
    const problems: string[] = [];
    const baseRun = JSON.stringify({
      head_sha: headSha,
      conclusion: 'success',
      event: 'workflow_dispatch',
    });
    const expectDenied = (
      label: string,
      result: ShellRun,
      marker: string,
      { baseNotice = false }: { baseNotice?: boolean } = {},
    ): void => {
      const text = `${result.stdout}${result.stderr}`;
      if (result.status === 0) problems.push(`${label} was accepted`);
      if (!text.includes(marker)) problems.push(`${label} refusal does not mention '${marker}'`);
      if (baseNotice && !text.includes('Base-only')) {
        problems.push(`${label} was not recognised as the legal ten-instance Base listing`);
      }
      if (!baseNotice && text.includes('Base-only')) {
        problems.push(`${label} was wrongly skipped as Base evidence`);
      }
    };

    const baseOnly = evidenceRun(
      runsJson([{ id: 201, event: 'workflow_dispatch', created_at: '2026-11-12T00:00:00Z' }]),
      null,
      null,
      [{ id: 201, run: baseRun, jobs: baseDispatchJobs() }],
    );
    expectDenied('a real ten-instance Base dispatch', baseOnly, 'missing CI evidence', {
      baseNotice: true,
    });
    // The normal Base skip is a notice, not an error annotation. Only the
    // final "no evidence" refusal may be an error in the Base-only case.
    if (!baseOnly.stdout.includes('::notice::')) {
      problems.push('the Base-only skip did not emit a ::notice:: annotation');
    }

    // A malformed ten-instance listing: a base job skipped. It must be refused
    // as malformed, never swallowed as Base evidence.
    const baseJobSkipped = evidenceRun(
      runsJson([{ id: 206, event: 'workflow_dispatch', created_at: '2026-11-12T00:30:00Z' }]),
      null,
      null,
      [{ id: 206, run: baseRun, jobs: baseJobsJson({ overrides: { lint: 'skipped' } }) }],
    );
    expectDenied(
      'a base job skipped in a ten-instance listing',
      baseJobSkipped,
      'concluded skipped',
    );

    // Missing heavy placeholder + an unexpected job (still ten entries).
    const unexpected = evidenceRun(
      runsJson([{ id: 207, event: 'workflow_dispatch', created_at: '2026-11-12T00:45:00Z' }]),
      null,
      null,
      [
        {
          id: 207,
          run: baseRun,
          jobs: baseJobsJson({ drop: ['fresh-install'], extra: [{ name: 'rogue' }] }),
        },
      ],
    );
    expectDenied(
      'a ten-instance listing with an unexpected job',
      unexpected,
      'outside the qualification contract',
    );

    // Duplicate base instance + a missing heavy placeholder (still ten entries).
    const duplicate = evidenceRun(
      runsJson([{ id: 208, event: 'workflow_dispatch', created_at: '2026-11-12T00:50:00Z' }]),
      null,
      null,
      [
        {
          id: 208,
          run: baseRun,
          jobs: baseJobsJson({ drop: ['fresh-install'], duplicate: ['lint'] }),
        },
      ],
    );
    expectDenied('a ten-instance listing with a duplicated job', duplicate, 'appears 2 times');

    // The old (unreal) thirteen-instance shape with eight expanded heavy legs
    // skipped must not be mistaken for a Base run.
    const expandedSkipped = evidenceRun(
      runsJson([{ id: 209, event: 'workflow_dispatch', created_at: '2026-11-12T00:55:00Z' }]),
      null,
      null,
      [{ id: 209, run: baseRun, jobs: expandedHeavySkippedJobs() }],
    );
    expectDenied(
      'the unreal thirteen-instance expanded-skip listing',
      expandedSkipped,
      'qualification contract',
    );

    // A newer malformed ten-instance run must not be skipped for an older Full.
    const malformedBeforeFull = evidenceRun(
      runsJson([
        { id: 210, event: 'workflow_dispatch', created_at: '2026-11-12T06:00:00Z' },
        { id: 202, event: 'workflow_dispatch', created_at: '2026-11-12T01:00:00Z' },
      ]),
      null,
      null,
      [
        {
          id: 210,
          run: baseRun,
          jobs: baseJobsJson({ overrides: { lint: 'skipped' } }),
        },
        { id: 202, run: baseRun, jobs: ciJobsJson() },
      ],
    );
    expectDenied(
      'a newer malformed ten-instance run before an older Full',
      malformedBeforeFull,
      'concluded skipped',
    );
    if (malformedBeforeFull.output.includes('run_id=202')) {
      problems.push('a newer malformed ten-instance run fell through to older Full evidence');
    }

    const wrongShaRun = JSON.stringify({
      head_sha: '2'.repeat(40),
      conclusion: 'success',
      event: 'workflow_dispatch',
    });
    const wrongSha = evidenceRun(
      runsJson([{ id: 204, event: 'workflow_dispatch', created_at: '2026-11-12T00:00:00Z' }]),
      null,
      null,
      [{ id: 204, run: wrongShaRun, jobs: ciJobsJson() }],
    );
    if (wrongSha.status === 0) {
      problems.push('a dispatch bound to another SHA was accepted');
    } else if (!`${wrongSha.stdout}${wrongSha.stderr}`.includes('bound to')) {
      problems.push('the wrong-SHA refusal does not name the binding mismatch');
    }
    // Candidate fallback must not walk past a newer Full-qualification
    // attempt that failed: an older green run may not mask the latest failure.
    const fullRun = JSON.stringify({
      head_sha: headSha,
      conclusion: 'success',
      event: 'workflow_dispatch',
    });
    const failedRun = JSON.stringify({
      head_sha: headSha,
      conclusion: 'failure',
      event: 'workflow_dispatch',
    });
    const failedFull = evidenceRun(
      runsJson([
        { id: 205, event: 'workflow_dispatch', created_at: '2026-11-12T05:00:00Z' },
        { id: 202, event: 'workflow_dispatch', created_at: '2026-11-12T01:00:00Z' },
      ]),
      null,
      null,
      [
        { id: 205, run: failedRun, jobs: ciJobsJson() },
        { id: 202, run: fullRun, jobs: ciJobsJson() },
      ],
    );
    if (failedFull.status === 0) {
      problems.push('a newer failed Full qualification was skipped for older green evidence');
    } else if (!`${failedFull.stdout}${failedFull.stderr}`.includes('failure')) {
      problems.push('the failed-Full refusal does not name the failed conclusion');
    }
    return {
      observed:
        problems.length === 0
          ? 'DENY (real Base skipped with a notice; malformed/wrong-SHA/failed-Full refused)'
          : 'NOT DENIED',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // A complete Full-qualification dispatch (all thirteen instances success) is
  // eligible. Candidate selection must also find it when a newer Base dispatch
  // exists: evidence is the SHA's contract-complete run, not the newest run.
  scenario('manual-publish-full-dispatch-is-eligible', 'ELIGIBLE', () => {
    const problems: string[] = [];
    const fullRun = JSON.stringify({
      head_sha: headSha,
      conclusion: 'success',
      event: 'workflow_dispatch',
    });
    const fullJobs = ciJobsJson();
    const onlyFull = evidenceRun(
      runsJson([{ id: 202, event: 'workflow_dispatch', created_at: '2026-11-12T01:00:00Z' }]),
      null,
      null,
      [{ id: 202, run: fullRun, jobs: fullJobs }],
    );
    if (onlyFull.status === 0 || !onlyFull.stderr.includes('no successful push/main CI evidence')) {
      problems.push('a Full dispatch without same-SHA main push evidence was not refused');
    }
    const push = {
      id: 111,
      event: 'push',
      head_branch: 'main',
      created_at: '2026-11-12T04:00:00Z',
    };
    const failedPush = evidenceRun(
      runsJson([
        { id: 202, event: 'workflow_dispatch', created_at: '2026-11-12T01:00:00Z' },
        { ...push, conclusion: 'failure' },
      ]),
      null,
      null,
      [{ id: 202, run: fullRun, jobs: fullJobs }],
    );
    if (
      failedPush.status === 0 ||
      !failedPush.stderr.includes('no successful push/main CI evidence')
    ) {
      problems.push('a Full dispatch masked a failed exact-SHA main push');
    }
    const baseRun = JSON.stringify({
      head_sha: headSha,
      conclusion: 'success',
      event: 'workflow_dispatch',
    });
    const shadowed = evidenceRun(
      runsJson([
        { id: 203, event: 'workflow_dispatch', created_at: '2026-11-12T03:00:00Z' },
        { id: 202, event: 'workflow_dispatch', created_at: '2026-11-12T01:00:00Z' },
        push,
      ]),
      null,
      null,
      [
        { id: 203, run: baseRun, jobs: baseDispatchJobs() },
        { id: 202, run: fullRun, jobs: fullJobs },
        { id: 111, run: '{}', jobs: baseDispatchJobs() },
      ],
    );
    if (shadowed.status !== 0) {
      problems.push(
        `a newer Base dispatch shadowed older Full evidence: ${shadowed.stderr.trim()}`,
      );
    } else if (!shadowed.output.includes('run_id=202')) {
      problems.push('the shadowed case did not record the Full run id');
    }
    if (!shadowed.stdout.includes('Base-only') || !shadowed.stdout.includes('::notice::')) {
      problems.push('the newer Base run was not skipped with a ::notice:: annotation');
    }
    if (`${shadowed.stdout}${shadowed.stderr}`.includes('::error::')) {
      problems.push('skipping a normal Base run emitted an error annotation');
    }
    const preferred = evidenceRun(
      runsJson([
        { id: 111, event: 'push', head_branch: 'main', created_at: '2026-11-12T04:00:00Z' },
        { id: 202, event: 'workflow_dispatch', created_at: '2026-11-12T01:00:00Z' },
      ]),
      null,
      null,
      [
        {
          id: 111,
          run: JSON.stringify({ head_sha: headSha, conclusion: 'success', event: 'push' }),
          jobs: ciJobsJson(),
        },
        { id: 202, run: fullRun, jobs: fullJobs },
      ],
    );
    if (preferred.status !== 0) {
      problems.push(`a valid dispatch plus push evidence was refused: ${preferred.stderr.trim()}`);
    } else if (!preferred.output.includes('run_id=202')) {
      problems.push('dispatch evidence was not preferred over the push run');
    }
    return {
      observed:
        problems.length === 0
          ? 'ELIGIBLE (a Full dispatch is evidence even with a newer Base run)'
          : 'NOT ELIGIBLE',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // ── 8. A failed or skipped release gate blocks publishing ───────────────
  scenario('manual-publish-with-failed-release-gate-is-refused', 'DENY', () => {
    const problems: string[] = [];
    const releaseJob = jobOf(release.doc, 'release');
    const base = {
      'github.event_name': 'workflow_dispatch',
      'inputs.operation': 'publish',
      'needs.dispatch-guard.result': 'success',
    };
    if (evaluateJob(releaseJob, { ...base, 'needs.release-gate.result': 'failure' })) {
      problems.push('a failed gate left the release job runnable');
    }
    if (evaluateJob(releaseJob, { ...base, 'needs.release-gate.result': 'skipped' })) {
      problems.push('a skipped gate left the release job runnable');
    }
    if (!evaluateJob(releaseJob, { ...base, 'needs.release-gate.result': 'success' })) {
      problems.push('a successful gate did not leave the release job runnable');
    }
    const gateIf = releaseJob.if ?? '';
    if (/result\s*==\s*'skipped'/u.test(gateIf)) {
      problems.push("the release job still carries a `result == 'skipped'` bypass");
    }
    if (/always\s*\(/u.test(gateIf)) {
      problems.push('the release job bypasses needs-gating with always()');
    }
    return {
      observed: problems.length === 0 ? 'DENY unless the gate succeeded' : 'NOT DENIED',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // ── 9. All gates satisfied ⇒ ELIGIBLE (never executed here) ─────────────
  scenario('manual-publish-all-gates-satisfied-is-eligible', 'ELIGIBLE', () => {
    const problems: string[] = [];
    const releaseJob = jobOf(release.doc, 'release');
    const context = {
      'github.event_name': 'workflow_dispatch',
      'inputs.operation': 'publish',
      'needs.dispatch-guard.result': 'success',
      'needs.release-gate.result': 'success',
    };
    if (!evaluateJob(releaseJob, context))
      problems.push('release job is not eligible when all gates pass');
    const publishStep = stepOf(releaseJob, 'Publish to npm');
    if (publishStep.if && !evaluateCondition(publishStep.if, context)) {
      problems.push('the publish step guard refuses the authorized run');
    }
    if (!(publishStep.run ?? '').includes('publish:npm')) {
      problems.push('the publish step does not run publish:npm');
    }
    return {
      observed:
        problems.length === 0 ? 'ELIGIBLE (no publish executed by this harness)' : 'NOT ELIGIBLE',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });
}

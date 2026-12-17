import { createGhSource, isOfflineFailure } from './evidence-bind-source.ts';
import { appendFileSync } from 'node:fs';
import {
  EVIDENCE_WORKFLOW,
  type CiJob,
  type CiRun,
  type EvidenceSource,
} from './evidence-bind-contract.ts';
import { CI_BASE_LISTING, CI_RUN_INSTANCES } from '../lib/ci-qualification.ts';

const FULL_LISTING = CI_RUN_INSTANCES.map((name) => ({ name, conclusion: 'success' }));

/**
 * The same exact names and conclusions the release workflow reads. Empty means
 * the API returned every required instance once, including the SHA guard.
 */
function contractFailures(jobs: readonly CiJob[], totalCount: number): string[] {
  return listingFailures(jobs, totalCount, FULL_LISTING);
}

function listingFailures(
  jobs: readonly CiJob[],
  totalCount: number,
  expected: readonly { name: string; conclusion: string }[],
): string[] {
  const failures: string[] = [];
  if (totalCount !== jobs.length) {
    failures.push(`CI jobs listing is incomplete (${jobs.length}/${totalCount})`);
  }
  const conclusions = new Map(expected.map(({ name, conclusion }) => [name, conclusion]));
  const counts = new Map<string, number>();
  for (const job of jobs) {
    counts.set(job.name, (counts.get(job.name) ?? 0) + 1);
    const conclusion = conclusions.get(job.name);
    if (conclusion === undefined) {
      failures.push(`CI job '${job.name}' is outside the qualification contract`);
    } else if (job.conclusion !== conclusion) {
      failures.push(
        `required CI job ${job.name} concluded ${job.conclusion ?? job.status}; expected ${conclusion}`,
      );
    }
  }
  for (const { name } of expected) {
    const count = counts.get(name) ?? 0;
    if (count === 0) failures.push(`required CI job instance ${name} is missing`);
    else if (count > 1) failures.push(`required CI job instance ${name} appears ${count} times`);
  }
  return failures;
}

function isMainPush(run: CiRun): boolean {
  return run.event === 'push' && run.headBranch === 'main';
}

function isSuccessful(run: CiRun, sha: string): boolean {
  return run.headSha === sha && run.status === 'completed' && run.conclusion === 'success';
}

function newestFirst(a: CiRun, b: CiRun): number {
  return b.createdAt.localeCompare(a.createdAt) || b.id - a.id;
}

function releaseCandidates(runs: readonly CiRun[], sha: string): CiRun[] {
  return runs
    .filter((run) => run.headSha === sha && (run.event === 'workflow_dispatch' || isMainPush(run)))
    .sort((a, b) => Number(isMainPush(a)) - Number(isMainPush(b)) || newestFirst(a, b));
}

function releaseRunFailure(run: CiRun): string {
  return `CI run ${run.id} concluded ${run.conclusion ?? run.status} before Full release qualification`;
}

interface MainPushProof {
  runId: number;
  jobs: CiJob[];
  jobListingTotal: number;
}

function mainPushFailures(
  sha: string,
  runs: CiRun[],
  proof: MainPushProof | null,
  qualification: CiRun,
): string[] {
  // A Full main push already satisfies both requirements.
  if (isMainPush(qualification)) return [];
  const push = proof && runs.find((run) => run.id === proof.runId);
  if (!proof || !push || !isMainPush(push) || !isSuccessful(push, sha)) {
    return [`no successful push/main CI evidence recorded for ${sha}`];
  }
  const base = listingFailures(proof.jobs, proof.jobListingTotal, CI_BASE_LISTING);
  const full = contractFailures(proof.jobs, proof.jobListingTotal);
  if (base.length === 0 || full.length === 0) return [];
  const failures = proof.jobs.some((job) => job.conclusion === 'skipped') ? base : full;
  return failures.map((failure) => `main push ${push.id}: ${failure}`);
}

export async function collectCiEvidence(
  source: Pick<EvidenceSource, 'listWorkflowRuns' | 'getRun' | 'listJobs'>,
  sha: string,
): Promise<{
  mainPushRunId: number | null;
  qualificationRun: CiRun | null;
  refusals: string[];
  skips: string[];
  notes: string[];
}> {
  const refusals: string[] = [];
  const skips: string[] = [];
  const notes: string[] = [];
  const rejectedRuns: string[] = [];
  let mainPush: MainPushProof | null = null;
  let qualificationRun: CiRun | null = null;
  try {
    const runs = await source.listWorkflowRuns(EVIDENCE_WORKFLOW, sha);
    for (const run of runs) {
      if (run.headSha !== sha) {
        refusals.push(
          `CI run ${run.id} is bound to ${run.headSha}, not the candidate ${sha}; refused`,
        );
      }
    }
    for (const run of releaseCandidates(runs, sha)) {
      if (qualificationRun && !isMainPush(run)) continue;
      const selectingReleaseRun = !qualificationRun;
      if (!isSuccessful(run, sha)) {
        if (!selectingReleaseRun) continue;
        refusals.push(releaseRunFailure(run));
        break;
      }
      const detail = await source.getRun(run.id);
      if (
        !detail ||
        detail.id !== run.id ||
        detail.headSha !== sha ||
        detail.event !== run.event ||
        detail.headBranch !== run.headBranch ||
        detail.attempt !== run.attempt
      ) {
        refusals.push(
          `CI run ${run.id} detail is bound to ${detail?.headSha ?? 'an unavailable candidate'}; expected the listed exact-SHA run and attempt for ${sha}`,
        );
        break;
      }
      if (!isSuccessful(detail, sha)) {
        refusals.push(releaseRunFailure(detail));
        break;
      }
      const listing = await source.listJobs(run.id);
      if (!listing) {
        rejectedRuns.push(`${run.id} (job listing unavailable)`);
        if (selectingReleaseRun) break;
        continue;
      }
      const failures = contractFailures(listing.jobs, listing.totalCount);
      const full = failures.length === 0;
      const base =
        !full && listingFailures(listing.jobs, listing.totalCount, CI_BASE_LISTING).length === 0;
      if (!full && !base) {
        rejectedRuns.push(`${run.id} (${failures.join('; ')})`);
        if (selectingReleaseRun) break;
        continue;
      }
      if (base && selectingReleaseRun) {
        notes.push(
          `CI run ${run.id} is Base-only evidence; continuing to look for Full qualification`,
        );
      }
      if (full && !qualificationRun) qualificationRun = run;
      if (isMainPush(run) && qualificationRun?.id !== run.id && !mainPush) {
        mainPush = { runId: run.id, jobs: listing.jobs, jobListingTotal: listing.totalCount };
      }
      if (qualificationRun && (isMainPush(qualificationRun) || mainPush)) break;
    }
    if (qualificationRun) {
      refusals.push(...mainPushFailures(sha, runs, mainPush, qualificationRun));
      if (qualificationRun.attempt > 1) {
        notes.push(
          `qualification run ${qualificationRun.id} qualified on attempt ${qualificationRun.attempt}`,
        );
      }
    } else {
      const shapes = runs
        .filter((run) => run.headSha === sha)
        .map(
          (run) =>
            `${run.id} (${run.event}/${run.headBranch ?? '-'}) ${run.conclusion ?? run.status}`,
        );
      const rejected = rejectedRuns.join('; ');
      refusals.push(
        shapes.length > 0
          ? `no ${EVIDENCE_WORKFLOW} run for ${sha} satisfies the qualification contract; runs seen: ${shapes.join(', ')}${rejected ? `; rejected: ${rejected}` : ''}`
          : `no ${EVIDENCE_WORKFLOW} run found for ${sha}; a cancelled or missing run is never qualification`,
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (isOfflineFailure(message)) skips.push(`CI runs: offline: ${message}`);
    else refusals.push(`CI runs: unavailable: ${message}`);
  }

  return { mainPushRunId: mainPush?.runId ?? null, qualificationRun, refusals, skips, notes };
}

/** Read-only CI authorization for an explicit release operation. */

if (import.meta.main) {
  const { REPOSITORY, CANDIDATE_SHA, GITHUB_OUTPUT } = process.env;
  if (
    !REPOSITORY ||
    !/^[\w.-]+\/[\w.-]+$/u.test(REPOSITORY) ||
    !CANDIDATE_SHA ||
    !/^[a-f0-9]{40}$/u.test(CANDIDATE_SHA) ||
    !GITHUB_OUTPUT
  ) {
    throw new Error('publish CI guard requires a repository, exact candidate SHA and output path');
  }

  const { qualificationRun, mainPushRunId, refusals, skips, notes } = await collectCiEvidence(
    createGhSource(REPOSITORY),
    CANDIDATE_SHA,
  );
  for (const note of notes) console.log(`::notice::${note}`);
  if (refusals.length || skips.length || !qualificationRun) {
    for (const failure of [...refusals, ...skips]) console.error(failure);
    console.error(
      '::error::missing CI evidence for publish (successful exact-SHA main push plus Full qualification required)',
    );
    process.exit(1);
  }
  appendFileSync(GITHUB_OUTPUT, `run_id=${qualificationRun.id}\n`);
  console.log(
    `Full CI run ${qualificationRun.id} and main push ${mainPushRunId ?? qualificationRun.id} verified for ${CANDIDATE_SHA}`,
  );
}

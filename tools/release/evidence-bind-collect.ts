/**
 * Collection and evaluation: the Full-qualification / main-push contract checks, the artifact listing completeness rule, the collector that queries every dimension through an EvidenceSource, and the fail-closed verdict evaluation over an evidence document.
 */
import { CI_BASE_LISTING, CI_RUN_INSTANCES } from '../repo/ci-qualification.ts';
import type {
  CiJob,
  CiRun,
  EvidenceDocument,
  EvidenceSource,
  EvidenceVerdict,
} from './evidence-bind-contract.ts';
import { EVIDENCE_WORKFLOW } from './evidence-bind-contract.ts';
import { alertSeverity, isOfflineFailure, isSkip, skipReason } from './evidence-bind-source.ts';

const FULL_LISTING = CI_RUN_INSTANCES.map((name) => ({ name, conclusion: 'success' }));

/**
 * The same exact names and conclusions the release workflow reads. Empty means
 * the API returned every required instance once, including the SHA guard.
 */
export function contractFailures(jobs: readonly CiJob[], totalCount: number): string[] {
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

function releaseSelectionFailures(document: EvidenceDocument, qualification: CiRun): string[] {
  const sha = document.candidate.sha;
  const candidates = releaseCandidates(document.ci.runs, sha);
  const selection = candidates.findIndex((run) => run.id === qualification.id);
  if (selection < 0) {
    return [
      `qualification run ${qualification.id} must be a same-SHA workflow_dispatch or push/main run for release`,
    ];
  }
  const failures: string[] = [];
  for (const run of candidates.slice(0, selection)) {
    if (!isSuccessful(run, sha)) {
      failures.push(releaseRunFailure(run));
      continue;
    }
    const proof = document.ci.skippedBaseRuns?.find((base) => base.runId === run.id);
    if (!proof) {
      failures.push(
        `CI run ${run.id} precedes the Full release run without a verified Base listing`,
      );
      continue;
    }
    for (const failure of listingFailures(proof.jobs, proof.jobListingTotal, CI_BASE_LISTING)) {
      failures.push(`CI run ${run.id}: ${failure}`);
    }
  }
  return failures;
}

function mainPushFailures(
  document: { candidate: { sha: string }; ci: EvidenceDocument['ci'] },
  qualification: CiRun,
): string[] {
  // The Full listing and outcome of this run are already checked separately.
  if (isMainPush(qualification)) return [];
  const proof = document.ci.mainPush;
  const sha = document.candidate.sha;
  const push = proof && document.ci.runs.find((run) => run.id === proof.runId);
  if (!proof || !push || !isMainPush(push) || !isSuccessful(push, sha)) {
    return [`no successful push/main CI evidence recorded for ${sha}`];
  }
  const base = listingFailures(proof.jobs, proof.jobListingTotal, CI_BASE_LISTING);
  const full = contractFailures(proof.jobs, proof.jobListingTotal);
  if (base.length === 0 || full.length === 0) return [];
  const failures = proof.jobs.some((job) => job.conclusion === 'skipped') ? base : full;
  return failures.map((failure) => `main push ${push.id}: ${failure}`);
}

function artifactListingFailures(ci: EvidenceDocument['ci'], runId: number): string[] {
  const { artifacts, artifactListingTotal } = ci;
  if (artifactListingTotal == null)
    return [`CI artifacts for qualification run ${runId} are unverified`];
  if (artifactListingTotal !== artifacts.length) {
    return [`CI artifacts listing is incomplete (${artifacts.length}/${artifactListingTotal})`];
  }
  return [];
}

/** Collect the CI-only proof consumed by both the live publish guard and evidence reports. */
export async function collectCiEvidence(
  source: EvidenceSource,
  sha: string,
  requireMainPush: boolean,
  verifyRun = false,
): Promise<{
  ci: EvidenceDocument['ci'];
  qualificationRun: CiRun | null;
  refusals: string[];
  skips: string[];
  notes: string[];
}> {
  const refusals: string[] = [];
  const skips: string[] = [];
  const notes: string[] = [];
  const ci: EvidenceDocument['ci'] = {
    origin: source.origin,
    runs: [],
    qualificationRunId: null,
    mainPush: null,
    skippedBaseRuns: [],
    selectionBasis: null,
    rejectedRuns: [],
    jobs: [],
    jobListingTotal: null,
    artifacts: [],
    artifactListingTotal: null,
  };
  const document = { candidate: { sha }, ci };

  // ── CI runs and the qualification selection ─────────────────────────────
  let qualificationRun: CiRun | null = null;
  try {
    const runs = await source.listWorkflowRuns(EVIDENCE_WORKFLOW, sha);
    document.ci.runs = runs;
    for (const run of runs) {
      if (run.headSha !== sha) {
        refusals.push(
          `CI run ${run.id} is bound to ${run.headSha}, not the candidate ${sha}; refused`,
        );
      }
    }
    const candidates = requireMainPush
      ? releaseCandidates(runs, sha)
      : runs.filter((run) => isSuccessful(run, sha)).sort(newestFirst);
    for (const run of candidates) {
      if (qualificationRun && !isMainPush(run)) continue;
      const selectingReleaseRun = requireMainPush && !qualificationRun;
      if (!isSuccessful(run, sha)) {
        if (!selectingReleaseRun) continue;
        refusals.push(releaseRunFailure(run));
        break;
      }
      if (verifyRun) {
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
      }
      const listing = await source.listJobs(run.id);
      if (!listing) {
        document.ci.rejectedRuns.push({ id: run.id, reason: 'job listing unavailable' });
        if (selectingReleaseRun) break;
        continue;
      }
      const failures = contractFailures(listing.jobs, listing.totalCount);
      const full = failures.length === 0;
      const base =
        !full && listingFailures(listing.jobs, listing.totalCount, CI_BASE_LISTING).length === 0;
      if (!full && !base) {
        document.ci.rejectedRuns.push({ id: run.id, reason: failures.join('; ') });
        if (selectingReleaseRun) break;
        continue;
      }
      const proof = { runId: run.id, jobs: listing.jobs, jobListingTotal: listing.totalCount };
      if (base && selectingReleaseRun) {
        document.ci.skippedBaseRuns!.push(proof);
        notes.push(
          `CI run ${run.id} is Base-only evidence; continuing to look for Full qualification`,
        );
      }
      if (full && !qualificationRun) {
        qualificationRun = run;
        document.ci.jobs = listing.jobs;
        document.ci.jobListingTotal = listing.totalCount;
        document.ci.selectionBasis =
          `run ${run.id} (${run.event}/${run.headBranch ?? '-'}) attempt ${run.attempt}: all ` +
          `${CI_RUN_INSTANCES.length} required job instances succeeded`;
      }
      if (
        requireMainPush &&
        isMainPush(run) &&
        qualificationRun?.id !== run.id &&
        !document.ci.mainPush
      ) {
        document.ci.mainPush = proof;
      }
      if (
        qualificationRun &&
        (!requireMainPush || isMainPush(qualificationRun) || document.ci.mainPush)
      )
        break;
    }
    if (qualificationRun) {
      document.ci.qualificationRunId = qualificationRun.id;
      if (requireMainPush) refusals.push(...mainPushFailures(document, qualificationRun));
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
      const rejected = document.ci.rejectedRuns
        .map((entry) => `${entry.id} (${entry.reason})`)
        .join('; ');
      refusals.push(
        shapes.length > 0
          ? `no ${EVIDENCE_WORKFLOW} run for ${sha} satisfies the qualification contract; runs seen: ${shapes.join(', ')}${rejected ? `; rejected: ${rejected}` : ''}`
          : `no ${EVIDENCE_WORKFLOW} run found for ${sha}; a cancelled or missing run is never qualification`,
      );
    }
  } catch (error) {
    const reason = skipReason(error);
    if (isSkip(error)) skips.push(`CI runs: ${reason}`);
    else refusals.push(`CI runs: ${reason}`);
  }

  return { ci, qualificationRun, refusals, skips, notes };
}

/** Collect the full evidence document for one candidate SHA. */
export async function collectEvidence(options: {
  source: EvidenceSource;
  sha: string;
  repository: string;
  pullRequest: number | null;
  tag: string;
  packages: readonly string[];
  /** Require a same-SHA Base or Full main push as well as Full qualification. */
  requireMainPush?: boolean;
  /** Separate source for the CodeQL alerts (fork candidate, base-repo PR ref). */
  codeqlSource?: EvidenceSource;
  now: string;
}): Promise<{ document: EvidenceDocument; verdict: EvidenceVerdict }> {
  const { source, sha, repository, pullRequest, tag, packages, now } = options;
  const requireMainPush = options.requireMainPush ?? false;
  const codeqlSource = options.codeqlSource ?? source;
  const refusals: string[] = [];
  const skips: string[] = [];
  const notes: string[] = [];

  const document: EvidenceDocument = {
    schemaVersion: 1,
    collectedAt: now,
    candidate: {
      sha,
      repository,
      pullRequest,
      tag,
      packages,
      workflow: EVIDENCE_WORKFLOW,
      requireMainPush,
    },
    ci: {
      origin: source.origin,
      runs: [],
      qualificationRunId: null,
      mainPush: null,
      skippedBaseRuns: [],
      selectionBasis: null,
      rejectedRuns: [],
      jobs: [],
      jobListingTotal: null,
      artifacts: [],
      artifactListingTotal: null,
    },
    codeql: { origin: codeqlSource.origin, ref: '', queriedAt: null, alerts: [], error: null },
    registry: { origin: source.origin, queriedAt: null, packages: [], error: null },
    git: {
      origin: source.origin,
      tag: { name: tag, sha: null, exists: false },
      release: { tag, exists: false, createdAt: null, htmlUrl: null },
    },
  };

  const ciEvidence = await collectCiEvidence(source, sha, requireMainPush);
  document.ci = ciEvidence.ci;
  const { qualificationRun } = ciEvidence;
  refusals.push(...ciEvidence.refusals);
  skips.push(...ciEvidence.skips);
  notes.push(...ciEvidence.notes);

  // ── Artifacts of the qualification run (job instances were listed during
  //     selection; a missing listing there already refused or skipped) ───────
  if (qualificationRun) {
    // ── Artifacts ─────────────────────────────────────────────────────────
    try {
      const listing = await source.listArtifacts(qualificationRun.id);
      if (listing) {
        document.ci.artifacts = listing.artifacts;
        document.ci.artifactListingTotal = listing.totalCount;
      }
      refusals.push(...artifactListingFailures(document.ci, qualificationRun.id));
    } catch (error) {
      const reason = skipReason(error);
      if (isSkip(error)) skips.push(`CI artifacts: ${reason}`);
      else refusals.push(`CI artifacts: ${reason}`);
    }
  }

  // ── CodeQL (authoritative list for the merge ref) ───────────────────────
  const codeqlRef = pullRequest ? `refs/pull/${pullRequest}/merge` : 'refs/heads/main';
  document.codeql.ref = codeqlRef;
  document.codeql.queriedAt = now;
  try {
    const answer = await codeqlSource.listCodeqlAlerts(codeqlRef);
    if ('error' in answer) {
      document.codeql.error = answer.error;
      if (isOfflineFailure(answer.error)) skips.push(`CodeQL alerts: offline: ${answer.error}`);
      else refusals.push(`CodeQL alerts: ${answer.error}`);
    } else {
      if (answer.ref !== codeqlRef) {
        const reason = `CodeQL answer is for ${answer.ref}, not the requested ${codeqlRef}`;
        document.codeql.error = reason;
        refusals.push(reason);
      }
      document.codeql.alerts = answer.alerts;
      const open = answer.alerts.filter((alert) => alert.state === 'open');
      if (open.length > 0) {
        notes.push(
          `${open.length} open CodeQL alert(s) on ${codeqlRef}: ${open
            .map((alert) => `#${alert.number} (${alertSeverity(alert)}, ${alert.ruleId})`)
            .join(', ')} — a disposition for each is required (REL-02)`,
        );
      }
    }
  } catch (error) {
    const reason = skipReason(error);
    document.codeql.error = reason;
    if (isSkip(error)) skips.push(`CodeQL alerts: ${reason}`);
    else refusals.push(`CodeQL alerts: ${reason}`);
  }

  // ── npm dist-tags ───────────────────────────────────────────────────────
  document.registry.queriedAt = now;
  for (const packageName of packages) {
    try {
      const evidence = await source.npmDistTags(packageName);
      document.registry.packages.push(evidence);
      if (evidence.error) {
        if (isOfflineFailure(evidence.error)) {
          skips.push(`dist-tags ${packageName}: offline: ${evidence.error}`);
        } else {
          refusals.push(`dist-tags ${packageName}: ${evidence.error}`);
        }
      }
    } catch (error) {
      const reason = skipReason(error);
      if (isSkip(error)) skips.push(`dist-tags ${packageName}: ${reason}`);
      else refusals.push(`dist-tags ${packageName}: ${reason}`);
    }
  }

  // ── tag / Release ───────────────────────────────────────────────────────
  try {
    const tagSha = await source.getTagSha(tag);
    document.git.tag = { name: tag, sha: tagSha, exists: tagSha !== null };
    if (tagSha && tagSha !== sha) {
      refusals.push(`tag ${tag} points at ${tagSha}, not the candidate ${sha}`);
    }
  } catch (error) {
    const reason = skipReason(error);
    document.git.tag.error = reason;
    if (isSkip(error)) skips.push(`tag ${tag}: ${reason}`);
    else refusals.push(`tag ${tag}: ${reason}`);
  }
  try {
    const release = await source.getRelease(tag);
    document.git.release = release
      ? { tag, exists: true, createdAt: release.createdAt, htmlUrl: release.htmlUrl }
      : { tag, exists: false, createdAt: null, htmlUrl: null };
    if (release && !document.git.tag.exists) {
      notes.push(`GitHub Release ${tag} exists while the Git tag is absent — verify before citing`);
    }
  } catch (error) {
    const reason = skipReason(error);
    document.git.release.error = reason;
    if (isSkip(error)) skips.push(`Release ${tag}: ${reason}`);
    else refusals.push(`Release ${tag}: ${reason}`);
  }

  return {
    document,
    verdict: { qualified: refusals.length === 0 && skips.length === 0, refusals, skips, notes },
  };
}

/**
 * Re-evaluate an already collected document. This is what \`--check\` runs, so a
 * recorded evidence block can be refused offline when its own contents do not
 * satisfy the contract (a cancelled run cited as qualification, a job instance
 * that is not success, a SHA mismatch).
 */
export function evaluateDocument(
  document: EvidenceDocument,
  expectSha: string | null,
  requireMainPush = document.candidate.requireMainPush,
): EvidenceVerdict {
  const refusals: string[] = [];
  const skips: string[] = [];
  const notes: string[] = [];
  const { sha } = document.candidate;
  if (expectSha && sha !== expectSha) {
    refusals.push(`evidence is bound to ${sha}, not the expected candidate ${expectSha}`);
  }
  for (const candidate of document.ci.runs) {
    if (candidate.headSha !== sha) {
      refusals.push(`CI run ${candidate.id} is bound to ${candidate.headSha}, not ${sha}`);
    }
  }
  const qualification = document.ci.runs.find((r) => r.id === document.ci.qualificationRunId);
  if (!qualification) {
    refusals.push(
      `no qualification run recorded for ${sha}; a cancelled or missing run is never qualification`,
    );
  } else {
    if (qualification.headSha !== sha) {
      refusals.push(
        `qualification run ${qualification.id} is bound to ${qualification.headSha}, not ${sha}`,
      );
    }
    if (requireMainPush) refusals.push(...releaseSelectionFailures(document, qualification));
    if (qualification.conclusion !== 'success' || qualification.status !== 'completed') {
      refusals.push(
        `qualification run ${qualification.id} concluded ${qualification.conclusion ?? qualification.status}; a non-success run is never qualification`,
      );
    }
    if (qualification.attempt > 1) {
      notes.push(
        `qualification run ${qualification.id} qualified on attempt ${qualification.attempt}`,
      );
    }
    if (document.ci.jobListingTotal === null || document.ci.jobs.length === 0) {
      refusals.push(`job instances of qualification run ${qualification.id} are not recorded`);
    } else {
      for (const failure of contractFailures(document.ci.jobs, document.ci.jobListingTotal)) {
        refusals.push(`run ${qualification.id}: ${failure}`);
      }
    }
    refusals.push(...artifactListingFailures(document.ci, qualification.id));
    if (requireMainPush) refusals.push(...mainPushFailures(document, qualification));
  }
  if (document.codeql.error) {
    if (isSkip(document.codeql.error)) skips.push(`CodeQL alerts: ${document.codeql.error}`);
    else refusals.push(`CodeQL alerts: ${document.codeql.error}`);
  } else if (document.codeql.alerts.length === 0 && document.codeql.queriedAt === null) {
    skips.push('CodeQL alerts: not queried');
  } else {
    const wrongRef = document.codeql.alerts.filter(
      (alert) => alert.ref && alert.ref !== document.codeql.ref,
    );
    if (wrongRef.length > 0) {
      refusals.push(`${wrongRef.length} CodeQL alert(s) are not on ${document.codeql.ref}`);
    }
    const open = document.codeql.alerts.filter((alert) => alert.state === 'open');
    if (open.length > 0) {
      notes.push(
        `${open.length} open CodeQL alert(s) on ${document.codeql.ref}: ${open
          .map((alert) => `#${alert.number} (${alert.severity}, ${alert.ruleId})`)
          .join(', ')} — a disposition for each is required (REL-02)`,
      );
    }
  }
  if (document.registry.packages.length !== document.candidate.packages.length) {
    refusals.push(
      `dist-tags recorded for ${document.registry.packages.length}/${document.candidate.packages.length} package(s)`,
    );
  }
  for (const pkg of document.registry.packages) {
    if (pkg.error) {
      if (isOfflineFailure(pkg.error)) skips.push(`dist-tags ${pkg.name}: offline`);
      else refusals.push(`dist-tags ${pkg.name}: ${pkg.error}`);
    }
  }
  if (document.git.tag.error) {
    const findings = isSkip(document.git.tag.error) ? skips : refusals;
    findings.push(`tag ${document.git.tag.name}: ${document.git.tag.error}`);
  } else if (document.git.tag.exists) {
    if (document.git.tag.sha !== sha) {
      refusals.push(`tag ${document.git.tag.name} points at ${document.git.tag.sha}, not ${sha}`);
    }
  } else {
    notes.push(
      `tag ${document.git.tag.name}: absent (expected before the owner's publish approval)`,
    );
  }
  if (document.git.release.error) {
    const findings = isSkip(document.git.release.error) ? skips : refusals;
    findings.push(`Release ${document.git.release.tag}: ${document.git.release.error}`);
  } else if (!document.git.release.exists) {
    notes.push(
      `GitHub Release ${document.git.release.tag}: absent (expected before the owner's publish approval)`,
    );
  }
  return { qualified: refusals.length === 0 && skips.length === 0, refusals, skips, notes };
}

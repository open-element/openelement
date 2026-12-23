#!/usr/bin/env node
/**
 * Release trust gate: a publish requires a successful same-SHA full
 * qualification run of the existing autoflow-ci.yml workflow. No new CI job
 * is added; this reads the Actions evidence the workflow already produced.
 *
 * Usage:
 *   GITHUB_REPOSITORY=owner/repo CANDIDATE_SHA=<40-hex> GH_TOKEN=<token> \
 *     node tools/release/qualification-evidence.ts
 *
 * `GH_TOKEN` takes precedence over `GITHUB_TOKEN`. When `GITHUB_OUTPUT` is
 * set, `run_id` and `run_url` are appended to it. The tool is read-only
 * against GitHub and fails closed on any API or evidence-contract error.
 */
import { appendFileSync } from 'node:fs';

export const EVIDENCE_WORKFLOW = 'autoflow-ci.yml';

/** The nine job instances of a full autoflow-ci.yml qualification dispatch. */
export const REQUIRED_QUALIFICATION_JOBS = [
  'sha-guard',
  'lint',
  'test',
  'e2e',
  'pack',
  'e2e-full (site-e2e)',
  'e2e-full (fixture-gates)',
  'bfcache',
  'fresh-install',
] as const;

const API_VERSION = '2022-11-28';
const DEFAULT_API_BASE = 'https://api.github.com';
const PER_PAGE = 100;
const MAX_PAGES = 20;
const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const SHA_PATTERN = /^[0-9a-f]{40}$/u;

export type FetchLike = (
  url: string,
  init: { headers: Record<string, string> },
) => Promise<Response>;

export interface QualificationRun {
  id: number;
  runAttempt: number | null;
  status: string;
  conclusion: string | null;
  event: string;
  headSha: string;
  htmlUrl: string;
  createdAt: string;
}

export interface QualificationJob {
  name: string;
  status: string;
  conclusion: string | null;
}

export interface QualificationEvidence {
  runId: number;
  runUrl: string;
  runAttempt: number | null;
  jobs: readonly string[];
}

export interface QualificationOptions {
  repository: string;
  candidateSha: string;
  token: string;
  fetchImpl?: FetchLike;
  apiBase?: string;
}

export interface QualificationCliConfig {
  repository: string;
  candidateSha: string;
  token: string;
  githubOutput: string | undefined;
}

/**
 * Verify the complete full-qualification contract for one run's latest-attempt
 * job listing: every required instance exactly once, completed with success,
 * and no job outside the contract.
 */
export function qualificationJobFailures(
  jobs: readonly Pick<QualificationJob, 'name' | 'status' | 'conclusion'>[],
): string[] {
  const required = new Set<string>(REQUIRED_QUALIFICATION_JOBS);
  const counts = new Map<string, number>();
  const failures: string[] = [];
  for (const job of jobs) {
    counts.set(job.name, (counts.get(job.name) ?? 0) + 1);
    if (!required.has(job.name)) {
      failures.push(`CI job '${job.name}' is outside the qualification contract`);
      continue;
    }
    if (job.status !== 'completed' || job.conclusion !== 'success') {
      const state =
        job.status === 'completed'
          ? `concluded ${job.conclusion ?? 'no conclusion'}`
          : `is ${job.status}`;
      failures.push(`required CI job ${job.name} ${state}; expected completed/success`);
    }
  }
  for (const name of REQUIRED_QUALIFICATION_JOBS) {
    const count = counts.get(name) ?? 0;
    if (count === 0) failures.push(`required CI job instance ${name} is missing`);
    else if (count > 1) failures.push(`required CI job instance ${name} appears ${count} times`);
  }
  return failures;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`GitHub API returned malformed ${label}`);
  }
  return value as Record<string, unknown>;
}

function parseRun(value: unknown): QualificationRun {
  const raw = asRecord(value, 'workflow run');
  const {
    id,
    run_attempt: attempt,
    status,
    conclusion,
    event,
    head_sha: headSha,
    html_url: htmlUrl,
    created_at: createdAt,
  } = raw;
  if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
    throw new Error('GitHub API workflow run has no numeric id');
  }
  if (
    typeof status !== 'string' ||
    typeof event !== 'string' ||
    typeof headSha !== 'string' ||
    typeof htmlUrl !== 'string' ||
    (conclusion !== null && typeof conclusion !== 'string') ||
    (attempt !== undefined && (typeof attempt !== 'number' || !Number.isInteger(attempt))) ||
    (createdAt !== undefined && typeof createdAt !== 'string')
  ) {
    throw new Error(`GitHub API workflow run ${id} is malformed`);
  }
  return {
    id,
    runAttempt: attempt ?? null,
    status,
    conclusion,
    event,
    headSha,
    htmlUrl,
    createdAt: createdAt ?? '',
  };
}

function parseJob(value: unknown): QualificationJob {
  const raw = asRecord(value, 'workflow job');
  const { name, status, conclusion } = raw;
  if (
    typeof name !== 'string' ||
    typeof status !== 'string' ||
    (conclusion !== null && typeof conclusion !== 'string')
  ) {
    throw new Error('GitHub API workflow job is malformed');
  }
  return { name, status, conclusion };
}

function authHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': API_VERSION,
    'User-Agent': 'openelement-qualification-evidence',
  };
}

function repositoryPath(repository: string): string {
  return repository.split('/').map(encodeURIComponent).join('/');
}

async function getJson(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  label: string,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, { headers });
  } catch (error) {
    throw new Error(`GitHub API ${label} request failed: ${errorMessage(error)}`);
  }
  if (!response.ok) {
    let detail = '';
    try {
      detail = (await response.text()).replace(/\s+/gu, ' ').trim().slice(0, 300);
    } catch {
      // Keep the HTTP status as the failure when the body cannot be read.
    }
    throw new Error(
      `GitHub API ${label} failed: HTTP ${response.status}${detail ? ` (${detail})` : ''}`,
    );
  }
  try {
    return await response.json();
  } catch (error) {
    throw new Error(`GitHub API ${label} returned invalid JSON: ${errorMessage(error)}`);
  }
}

async function listQualificationRuns(
  fetchImpl: FetchLike,
  apiBase: string,
  repository: string,
  candidateSha: string,
  headers: Record<string, string>,
): Promise<QualificationRun[]> {
  const runs: QualificationRun[] = [];
  const seen = new Set<number>();
  let totalCount: number | undefined;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const query = new URLSearchParams({
      head_sha: candidateSha,
      event: 'workflow_dispatch',
      status: 'completed',
      per_page: String(PER_PAGE),
      page: String(page),
    });
    const url =
      `${apiBase}/repos/${repositoryPath(repository)}/actions/workflows/` +
      `${encodeURIComponent(EVIDENCE_WORKFLOW)}/runs?${query}`;
    const payload = asRecord(
      await getJson(fetchImpl, url, headers, `workflow runs for ${candidateSha}`),
      'workflow runs response',
    );
    if (!Array.isArray(payload.workflow_runs)) {
      throw new Error('GitHub API workflow runs response has no workflow_runs array');
    }
    if (typeof payload.total_count === 'number') totalCount = payload.total_count;
    for (const raw of payload.workflow_runs) {
      const run = parseRun(raw);
      if (seen.has(run.id)) throw new Error(`GitHub API returned duplicate workflow run ${run.id}`);
      seen.add(run.id);
      runs.push(run);
    }
    if (payload.workflow_runs.length < PER_PAGE) break;
    if (totalCount !== undefined && runs.length >= totalCount) break;
    if (page === MAX_PAGES) {
      throw new Error(
        `GitHub API workflow run listing exceeded ${MAX_PAGES} pages for ${candidateSha}`,
      );
    }
  }
  if (totalCount !== undefined && runs.length < totalCount) {
    throw new Error(
      `GitHub API workflow run listing is incomplete (${runs.length}/${totalCount}) for ${candidateSha}`,
    );
  }
  return runs;
}

async function listRunJobs(
  fetchImpl: FetchLike,
  apiBase: string,
  repository: string,
  runId: number,
  headers: Record<string, string>,
): Promise<QualificationJob[]> {
  const jobs: QualificationJob[] = [];
  let totalCount: number | undefined;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const query = new URLSearchParams({
      per_page: String(PER_PAGE),
      page: String(page),
      filter: 'latest',
    });
    const url = `${apiBase}/repos/${repositoryPath(repository)}/actions/runs/${runId}/jobs?${query}`;
    const payload = asRecord(
      await getJson(fetchImpl, url, headers, `jobs for workflow run ${runId}`),
      'workflow jobs response',
    );
    if (!Array.isArray(payload.jobs)) {
      throw new Error(`GitHub API jobs response for run ${runId} has no jobs array`);
    }
    if (typeof payload.total_count === 'number') totalCount = payload.total_count;
    for (const raw of payload.jobs) jobs.push(parseJob(raw));
    if (payload.jobs.length < PER_PAGE) break;
    if (totalCount !== undefined && jobs.length >= totalCount) break;
    if (page === MAX_PAGES) {
      throw new Error(`GitHub API job listing exceeded ${MAX_PAGES} pages for run ${runId}`);
    }
  }
  if (totalCount !== undefined && jobs.length < totalCount) {
    throw new Error(
      `GitHub API job listing is incomplete (${jobs.length}/${totalCount}) for run ${runId}`,
    );
  }
  return jobs;
}

/**
 * Find a completed, successful `workflow_dispatch` autoflow-ci.yml run for the
 * exact candidate SHA whose latest-attempt jobs satisfy the full contract.
 */
export async function findQualificationEvidence(
  options: QualificationOptions,
): Promise<QualificationEvidence> {
  const { repository, candidateSha, token } = options;
  if (!REPOSITORY_PATTERN.test(repository)) {
    throw new Error('qualification-evidence: repository must be owner/repo');
  }
  if (!SHA_PATTERN.test(candidateSha)) {
    throw new Error('qualification-evidence: candidate SHA must be a full 40-character commit SHA');
  }
  if (!token) throw new Error('qualification-evidence: GH_TOKEN or GITHUB_TOKEN is required');
  const fetchImpl: FetchLike = options.fetchImpl ?? fetch;
  const apiBase = options.apiBase ?? DEFAULT_API_BASE;
  const headers = authHeaders(token);
  const runs = await listQualificationRuns(fetchImpl, apiBase, repository, candidateSha, headers);
  const ordered = [...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  const rejected: string[] = [];
  for (const run of ordered) {
    if (
      run.headSha !== candidateSha ||
      run.event !== 'workflow_dispatch' ||
      run.status !== 'completed'
    ) {
      rejected.push(`run ${run.id} is ${run.event}/${run.status} for ${run.headSha}`);
      continue;
    }
    if (run.conclusion !== 'success') {
      rejected.push(`run ${run.id} concluded ${run.conclusion ?? 'no conclusion'}`);
      continue;
    }
    const jobs = await listRunJobs(fetchImpl, apiBase, repository, run.id, headers);
    const failures = qualificationJobFailures(jobs);
    if (failures.length === 0) {
      return {
        runId: run.id,
        runUrl: run.htmlUrl,
        runAttempt: run.runAttempt,
        jobs: [...REQUIRED_QUALIFICATION_JOBS],
      };
    }
    rejected.push(`run ${run.id}: ${failures.join('; ')}`);
  }
  const header =
    `No completed successful ${EVIDENCE_WORKFLOW} workflow_dispatch full-qualification run ` +
    `for ${candidateSha} in ${repository}`;
  throw new Error(
    rejected.length === 0
      ? `${header}: no qualifying runs were returned by the GitHub API`
      : `${header}: ${rejected.join(' | ')}`,
  );
}

/** Read and validate the CLI environment contract. */
export function readQualificationConfig(
  env: Record<string, string | undefined> = process.env,
): QualificationCliConfig {
  const repository = env.GITHUB_REPOSITORY?.trim() ?? '';
  if (!REPOSITORY_PATTERN.test(repository)) {
    throw new Error('qualification-evidence: GITHUB_REPOSITORY must be owner/repo');
  }
  const candidateSha = (env.CANDIDATE_SHA?.trim() ?? '').toLowerCase();
  if (!SHA_PATTERN.test(candidateSha)) {
    throw new Error('qualification-evidence: CANDIDATE_SHA must be a full 40-character commit SHA');
  }
  const token = env.GH_TOKEN?.trim() || env.GITHUB_TOKEN?.trim() || '';
  if (!token) throw new Error('qualification-evidence: GH_TOKEN or GITHUB_TOKEN is required');
  return {
    repository,
    candidateSha,
    token,
    githubOutput: env.GITHUB_OUTPUT?.trim() || undefined,
  };
}

async function main(): Promise<void> {
  const config = readQualificationConfig();
  const evidence = await findQualificationEvidence({
    repository: config.repository,
    candidateSha: config.candidateSha,
    token: config.token,
  });
  if (config.githubOutput) {
    appendFileSync(config.githubOutput, `run_id=${evidence.runId}\nrun_url=${evidence.runUrl}\n`);
  }
  console.log(
    `Qualification evidence verified: ${EVIDENCE_WORKFLOW} workflow_dispatch run ` +
      `${evidence.runId} (${evidence.runUrl}) succeeded all ` +
      `${REQUIRED_QUALIFICATION_JOBS.length} required job instances for ${config.candidateSha}`,
  );
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(`::error::${errorMessage(error)}`);
    console.error(
      'Refusing release: a completed successful same-SHA full qualification run ' +
        'with all 9 required job instances is required.',
    );
    process.exitCode = 1;
  }
}

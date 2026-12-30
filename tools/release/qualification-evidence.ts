#!/usr/bin/env node
/**
 * Release trust gate: publish needs a successful same-SHA full qualification
 * run of the existing autoflow-ci.yml, read via preinstalled `gh api
 * --paginate --slurp`; no new CI job. GH_TOKEN wins over GITHUB_TOKEN;
 * optional GITHUB_OUTPUT receives run_id/run_url. Read-only; fails closed on
 * gh/API, invalid JSON, truncation and contract errors.
 *
 *   GITHUB_REPOSITORY=owner/repo CANDIDATE_SHA=<40-hex> GH_TOKEN=<token> \
 *     node tools/release/qualification-evidence.ts
 */
import { execFile } from 'node:child_process';
import { appendFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

// This script runs before pnpm install with Node built-ins only, so the
// main-module guard is inlined instead of imported from tools/lib.
// import.meta.main is undefined on the Node 22.12 floor.
function isMainModule(meta: ImportMeta): boolean {
  if (typeof meta.main === 'boolean') return meta.main;
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(meta.url));
  } catch {
    return false;
  }
}

export const EVIDENCE_WORKFLOW = 'autoflow-ci.yml';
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

const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const SHA_PATTERN = /^[0-9a-f]{40}$/u;

export type GhRunner = (args: string[]) => Promise<string>;

type QualificationJob = { name: string; status: string; conclusion: string | null };
type GhOptions = { repository: string; candidateSha: string; runner: GhRunner };

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
const isString = (value: unknown): value is string => typeof value === 'string';
const isStringOrNull = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function record(value: unknown, message: string): Record<string, unknown> {
  assert(typeof value === 'object' && value !== null && !Array.isArray(value), message);
  return value as Record<string, unknown>;
}

/** Full-qualification contract: all nine instances exactly once, completed/success, no extras. */
export function qualificationJobFailures(jobs: readonly QualificationJob[]): string[] {
  const required = new Set<string>(REQUIRED_QUALIFICATION_JOBS);
  const counts = new Map<string, number>();
  const failures: string[] = [];
  for (const job of jobs) {
    counts.set(job.name, (counts.get(job.name) ?? 0) + 1);
    if (!required.has(job.name)) {
      failures.push(`CI job '${job.name}' is outside the qualification contract`);
    } else if (job.status !== 'completed' || job.conclusion !== 'success') {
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

/** Aggregate --slurp pages and refuse any total_count mismatch (truncation/duplication). */
function parsePages(stdout: string, key: 'workflow_runs' | 'jobs', label: string): unknown[] {
  let pages: unknown;
  try {
    pages = JSON.parse(stdout);
  } catch (error) {
    throw new Error(`gh api ${label} returned invalid JSON: ${errorMessage(error)}`);
  }
  assert(Array.isArray(pages) && pages.length > 0, `gh api ${label} returned no JSON pages`);
  const items: unknown[] = [];
  let total: number | undefined;
  for (const page of pages) {
    const { total_count: count, [key]: list } = record(
      page,
      `gh api ${label} returned a malformed page`,
    );
    assert(
      typeof count === 'number' && Number.isInteger(count) && count >= 0 && Array.isArray(list),
      `gh api ${label} returned a malformed page`,
    );
    assert(total === undefined || count === total, `gh api ${label} pages disagree on total_count`);
    total = count;
    items.push(...(list as unknown[]));
  }
  assert(
    total !== undefined && items.length === total,
    `gh api ${label} collection is incomplete or duplicated ` +
      `(collected ${items.length}, total_count=${total ?? 'missing'}); refusing truncated evidence`,
  );
  return items;
}

function parseRun(value: unknown) {
  const raw = record(value, 'gh api workflow runs returned a malformed run');
  const id = typeof raw.id === 'number' && Number.isInteger(raw.id) && raw.id > 0 ? raw.id : 0;
  assert(id > 0, 'gh api workflow runs returned a malformed run');
  return {
    id,
    runAttempt: typeof raw.run_attempt === 'number' ? raw.run_attempt : null,
    status: isString(raw.status) ? raw.status : '',
    conclusion: isStringOrNull(raw.conclusion) ? raw.conclusion : null,
    event: isString(raw.event) ? raw.event : '',
    headSha: isString(raw.head_sha) ? raw.head_sha : '',
    htmlUrl: isString(raw.html_url) ? raw.html_url : '',
    createdAt: isString(raw.created_at) ? raw.created_at : '',
  };
}

function parseJob(value: unknown): QualificationJob {
  const raw = record(value, 'gh api jobs returned a malformed job');
  return {
    name: isString(raw.name) ? raw.name : '',
    status: isString(raw.status) ? raw.status : '',
    conclusion: isStringOrNull(raw.conclusion) ? raw.conclusion : null,
  };
}

/** Find a completed, successful same-SHA workflow_dispatch run with all nine jobs succeeded. */
export async function findQualificationEvidence(options: GhOptions) {
  const { repository, candidateSha, runner } = options;
  assert(REPOSITORY_PATTERN.test(repository), 'repository must be owner/repo');
  assert(SHA_PATTERN.test(candidateSha), 'candidate SHA must be a full 40-character commit SHA');
  assert(typeof runner === 'function', 'an injectable gh runner is required');
  const api = (endpoint: string): Promise<string> =>
    runner(['api', '--paginate', '--slurp', endpoint]);
  const runsPath = `repos/${repository}/actions/workflows/${EVIDENCE_WORKFLOW}/runs?head_sha=${candidateSha}&event=workflow_dispatch&status=completed&per_page=100`;
  const runs = parsePages(await api(runsPath), 'workflow_runs', 'workflow runs').map(parseRun);
  const seen = new Set<number>();
  for (const run of runs) {
    assert(!seen.has(run.id), `gh api returned duplicate workflow run ${run.id}`);
    seen.add(run.id);
  }
  runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  const rejected: string[] = [];
  for (const run of runs) {
    const invalid =
      run.headSha !== candidateSha ||
      run.event !== 'workflow_dispatch' ||
      run.status !== 'completed'
        ? `run ${run.id} is ${run.event}/${run.status} for ${run.headSha}`
        : run.conclusion !== 'success'
          ? `run ${run.id} concluded ${run.conclusion ?? 'no conclusion'}`
          : null;
    if (invalid) {
      rejected.push(invalid);
      continue;
    }
    const jobsPath = `repos/${repository}/actions/runs/${run.id}/jobs?per_page=100&filter=latest`;
    const failures = qualificationJobFailures(
      parsePages(await api(jobsPath), 'jobs', `jobs for run ${run.id}`).map(parseJob),
    );
    if (failures.length === 0) {
      return {
        runId: run.id,
        runUrl: run.htmlUrl || `https://github.com/${repository}/actions/runs/${run.id}`,
        runAttempt: run.runAttempt,
        jobs: [...REQUIRED_QUALIFICATION_JOBS],
      };
    }
    rejected.push(`run ${run.id}: ${failures.join('; ')}`);
  }
  const header = `No completed successful ${EVIDENCE_WORKFLOW} workflow_dispatch full-qualification run for ${candidateSha} in ${repository}`;
  if (rejected.length === 0)
    throw new Error(`${header}: no qualifying runs were returned by gh api`);
  throw new Error(`${header}: ${rejected.join(' | ')}`);
}

/** Production gh runner; zero external deps (runs before pnpm install), token via env only. */
export function createGhRunner(token: string): GhRunner {
  return (args) =>
    new Promise((resolve, reject) => {
      execFile(
        'gh',
        args,
        {
          env: { ...process.env, GH_TOKEN: token },
          maxBuffer: 16 * 1024 * 1024,
        },
        (error, stdout, stderr) => {
          if (!error) {
            resolve(stdout);
            return;
          }
          const detail = stderr.trim() || stdout.trim() || error.message;
          reject(new Error(`gh ${args.join(' ')} failed: ${detail}`));
        },
      );
    });
}

/** Read and validate the CLI environment contract. */
export function readQualificationConfig(env: Record<string, string | undefined> = process.env) {
  const repository = env.GITHUB_REPOSITORY?.trim() ?? '';
  assert(REPOSITORY_PATTERN.test(repository), 'GITHUB_REPOSITORY must be owner/repo');
  const candidateSha = (env.CANDIDATE_SHA?.trim() ?? '').toLowerCase();
  assert(SHA_PATTERN.test(candidateSha), 'CANDIDATE_SHA must be a full 40-character commit SHA');
  const token = env.GH_TOKEN?.trim() || env.GITHUB_TOKEN?.trim() || '';
  assert(token, 'GH_TOKEN or GITHUB_TOKEN is required');
  return { repository, candidateSha, token, githubOutput: env.GITHUB_OUTPUT?.trim() || undefined };
}

if (isMainModule(import.meta)) {
  try {
    const config = readQualificationConfig();
    const evidence = await findQualificationEvidence({
      ...config,
      runner: createGhRunner(config.token),
    });
    if (config.githubOutput) {
      appendFileSync(config.githubOutput, `run_id=${evidence.runId}\nrun_url=${evidence.runUrl}\n`);
    }
    console.log(
      `Qualification evidence verified: ${EVIDENCE_WORKFLOW} workflow_dispatch run ${evidence.runId} (${evidence.runUrl}) succeeded all ${REQUIRED_QUALIFICATION_JOBS.length} required job instances for ${config.candidateSha}`,
    );
  } catch (error) {
    console.error(`::error::${errorMessage(error)}`);
    console.error(
      'Refusing release: same-SHA full qualification with all 9 job instances is required.',
    );
    process.exitCode = 1;
  }
}

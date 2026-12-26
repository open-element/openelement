import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parse } from 'yaml';
import {
  EVIDENCE_WORKFLOW,
  REQUIRED_QUALIFICATION_JOBS,
  findQualificationEvidence,
  qualificationJobFailures,
  readQualificationConfig,
  type GhRunner,
} from './qualification-evidence.ts';

const REPO = 'open-element/openelement';
const SHA = '831a373ea0edbc3d81ea5a24899c848c9ca289a0';
const RUN = 51144124707;

function apiRun(id: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    run_attempt: 1,
    status: 'completed',
    conclusion: 'success',
    event: 'workflow_dispatch',
    head_sha: SHA,
    html_url: `https://github.com/${REPO}/actions/runs/${id}`,
    created_at: '2026-12-22T19:04:53Z',
    ...extra,
  };
}

function apiJob(name: string, extra: Record<string, unknown> = {}) {
  return { name, status: 'completed', conclusion: 'success', ...extra };
}

const allJobs = () => REQUIRED_QUALIFICATION_JOBS.map((name) => apiJob(name));
const runsPage = (runs: unknown[], total = runs.length) => ({
  total_count: total,
  workflow_runs: runs,
});
const jobsPage = (jobs: unknown[], total = jobs.length) => ({ total_count: total, jobs });

function jsonRunner(handler: (args: string[]) => unknown): GhRunner {
  return (args) => Promise.resolve(JSON.stringify(handler(args)));
}

function options(runner: GhRunner) {
  return { repository: REPO, candidateSha: SHA, runner };
}

test('qualificationJobFailures requires the nine instances exactly once, completed and successful', () => {
  expect(qualificationJobFailures(allJobs())).toEqual([]);
  const cancelled = allJobs().map((job) =>
    job.name === 'e2e-full (site-e2e)' ? { ...job, conclusion: 'cancelled' } : job,
  );
  expect(qualificationJobFailures(cancelled)).toEqual([
    'required CI job e2e-full (site-e2e) concluded cancelled; expected completed/success',
  ]);
  expect(qualificationJobFailures(allJobs().filter((job) => job.name !== 'bfcache'))).toContain(
    'required CI job instance bfcache is missing',
  );
  expect(qualificationJobFailures([...allJobs(), apiJob('unexpected-job')])).toContain(
    "CI job 'unexpected-job' is outside the qualification contract",
  );
  expect(qualificationJobFailures([...allJobs(), apiJob('lint')])).toContain(
    'required CI job instance lint appears 2 times',
  );
});

test('findQualificationEvidence returns the run id/url after all nine jobs succeed', async () => {
  const calls: string[][] = [];
  const runner: GhRunner = (args) => {
    calls.push(args);
    const endpoint = args.at(-1) ?? '';
    if (endpoint.includes('/runs?')) {
      return Promise.resolve(JSON.stringify([runsPage([apiRun(RUN)])]));
    }
    if (endpoint.includes(`/runs/${RUN}/jobs?`)) {
      return Promise.resolve(JSON.stringify([jobsPage(allJobs())]));
    }
    return Promise.reject(new Error(`unexpected gh call ${endpoint}`));
  };
  const evidence = await findQualificationEvidence(options(runner));
  expect(evidence).toEqual({
    runId: RUN,
    runUrl: `https://github.com/${REPO}/actions/runs/${RUN}`,
    runAttempt: 1,
    jobs: [...REQUIRED_QUALIFICATION_JOBS],
  });
  expect(calls).toEqual([
    [
      'api',
      '--paginate',
      '--slurp',
      `repos/${REPO}/actions/workflows/${EVIDENCE_WORKFLOW}/runs?head_sha=${SHA}&event=workflow_dispatch&status=completed&per_page=100`,
    ],
    [
      'api',
      '--paginate',
      '--slurp',
      `repos/${REPO}/actions/runs/${RUN}/jobs?per_page=100&filter=latest`,
    ],
  ]);
});

test('findQualificationEvidence aggregates --slurp pages and returns the newest qualifying run', async () => {
  const older = 100;
  const newer = 101;
  const runner = jsonRunner((args) => {
    const endpoint = args.at(-1) ?? '';
    if (endpoint.includes('/runs?')) {
      return [
        runsPage([apiRun(older, { created_at: '2026-12-22T19:00:00Z' })], 2),
        runsPage([apiRun(newer, { created_at: '2026-12-22T20:00:00Z' })], 2),
      ];
    }
    if (endpoint.includes(`/runs/${newer}/jobs?`)) {
      return [
        jobsPage(
          allJobs().map((job) =>
            job.name === 'bfcache' ? { ...job, conclusion: 'failure' } : job,
          ),
        ),
      ];
    }
    if (endpoint.includes(`/runs/${older}/jobs?`)) return [jobsPage(allJobs())];
    throw new Error(`unexpected gh call ${endpoint}`);
  });
  await expect(findQualificationEvidence(options(runner))).resolves.toMatchObject({ runId: older });
});

test('cancelled and failed runs are refused when none qualifies', async () => {
  let jobQueries = 0;
  const runner = jsonRunner((args) => {
    const endpoint = args.at(-1) ?? '';
    if (!endpoint.includes('/runs?')) {
      jobQueries += 1;
      return [jobsPage(allJobs())];
    }
    return [
      runsPage([
        apiRun(51142320037, { conclusion: 'cancelled' }),
        apiRun(51141825698, { conclusion: 'failure' }),
      ]),
    ];
  });
  await expect(findQualificationEvidence(options(runner))).rejects.toThrow(
    /run 51142320037 concluded cancelled[\s\S]*run 51141825698 concluded failure/u,
  );
  expect(jobQueries).toBe(0);
});

test('truncated pages, invalid JSON and runner errors fail closed', async () => {
  const truncatedRuns = jsonRunner(() => [runsPage([apiRun(RUN)], 3)]);
  await expect(findQualificationEvidence(options(truncatedRuns))).rejects.toThrow(
    'collection is incomplete or duplicated (collected 1, total_count=3)',
  );
  const truncatedJobs = jsonRunner((args) =>
    args.at(-1)?.includes('/runs?') ? [runsPage([apiRun(RUN)])] : [jobsPage(allJobs(), 10)],
  );
  await expect(findQualificationEvidence(options(truncatedJobs))).rejects.toThrow(
    'collection is incomplete or duplicated (collected 9, total_count=10)',
  );
  const invalidJson: GhRunner = () => Promise.resolve('not json');
  await expect(findQualificationEvidence(options(invalidJson))).rejects.toThrow(
    'returned invalid JSON',
  );
  const ghError: GhRunner = () => Promise.reject(new Error('gh api ... failed: HTTP 403'));
  await expect(findQualificationEvidence(options(ghError))).rejects.toThrow('HTTP 403');
});

test('readQualificationConfig validates env and prefers GH_TOKEN over GITHUB_TOKEN', () => {
  expect(
    readQualificationConfig({
      GITHUB_REPOSITORY: REPO,
      CANDIDATE_SHA: SHA.toUpperCase(),
      GH_TOKEN: 'gh-token',
      GITHUB_TOKEN: 'github-token',
    }),
  ).toEqual({ repository: REPO, candidateSha: SHA, token: 'gh-token', githubOutput: undefined });
  expect(
    readQualificationConfig({
      GITHUB_REPOSITORY: REPO,
      CANDIDATE_SHA: SHA,
      GITHUB_TOKEN: 'github-token',
    }).token,
  ).toBe('github-token');
  expect(() => readQualificationConfig({ GITHUB_REPOSITORY: REPO, CANDIDATE_SHA: SHA })).toThrow(
    'GH_TOKEN or GITHUB_TOKEN is required',
  );
  expect(() =>
    readQualificationConfig({ GITHUB_REPOSITORY: 'bad', CANDIDATE_SHA: SHA, GH_TOKEN: 't' }),
  ).toThrow('GITHUB_REPOSITORY must be owner/repo');
  expect(() =>
    readQualificationConfig({ GITHUB_REPOSITORY: REPO, CANDIDATE_SHA: 'abc', GH_TOKEN: 't' }),
  ).toThrow('CANDIDATE_SHA must be a full 40-character commit SHA');
});

test('workflow contract: autoflow-ci full qualification and autoflow-release guard stay aligned', () => {
  interface Job {
    needs?: string | string[];
    if?: string;
    env?: Record<string, string>;
    strategy?: { matrix?: { leg?: unknown } };
    steps?: Array<{ run?: string; env?: Record<string, string> }>;
  }
  interface Workflow {
    on?: { workflow_dispatch?: { inputs?: Record<string, unknown> } };
    jobs?: Record<string, Job>;
  }
  const read = (name: string): Workflow =>
    parse(
      readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8'),
    ) as Workflow;
  const ci = read('autoflow-ci.yml');
  const ciJobs = ci.jobs ?? {};
  expect(ci.on?.workflow_dispatch?.inputs?.full_qualification).toBeDefined();
  expect(ciJobs['e2e-full']?.strategy?.matrix?.leg).toEqual(['site-e2e', 'fixture-gates']);
  const instances: string[] = [];
  for (const [id, job] of Object.entries(ciJobs)) {
    const legs = job.strategy?.matrix?.leg;
    if (legs === undefined) {
      instances.push(id);
      continue;
    }
    expect(Array.isArray(legs)).toBe(true);
    for (const leg of legs as unknown[]) instances.push(`${id} (${String(leg)})`);
  }
  expect(instances.sort()).toEqual([...REQUIRED_QUALIFICATION_JOBS].sort());

  const release = read('autoflow-release.yml');
  const guard = release.jobs?.['qualification-guard'];
  expect(guard).toBeDefined();
  expect(guard?.needs).toEqual(['dispatch-guard']);
  const invocation = (guard?.steps ?? []).find((step) =>
    step.run?.includes('tools/release/qualification-evidence.ts'),
  );
  expect(invocation).toBeDefined();
  expect(invocation?.env?.CANDIDATE_SHA).toBe('${{ github.sha }}');
  const releaseJob = release.jobs?.release;
  const needs = Array.isArray(releaseJob?.needs)
    ? releaseJob.needs
    : releaseJob?.needs
      ? [releaseJob.needs]
      : [];
  expect(needs).toContain('qualification-guard');
  expect(releaseJob?.if).toContain("needs.qualification-guard.result == 'success'");
});

test('qualification-evidence.ts uses only Node built-in modules (runs before pnpm install)', () => {
  const source = readFileSync(new URL('./qualification-evidence.ts', import.meta.url), 'utf8');
  const specifiers = [...source.matchAll(/^\s*import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/gm)].map(
    (match) => match[1]!,
  );
  expect(specifiers.length).toBeGreaterThan(0);
  expect(specifiers.every((specifier) => specifier.startsWith('node:'))).toBe(true);
});

import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { parse } from 'yaml';
import {
  EVIDENCE_WORKFLOW,
  REQUIRED_QUALIFICATION_JOBS,
  findQualificationEvidence,
  qualificationJobFailures,
  readQualificationConfig,
  type FetchLike,
} from './qualification-evidence.ts';

const REPO = 'open-element/openelement';
const SHA = '831a373ea0edbc3d81ea5a24899c848c9ca289a0';
const PASSING_RUN = 51144124707;
const TOKEN = 'test-token';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function apiRun(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id,
    run_attempt: 1,
    status: 'completed',
    conclusion: 'success',
    event: 'workflow_dispatch',
    head_sha: SHA,
    html_url: `https://github.com/${REPO}/actions/runs/${id}`,
    created_at: '2026-12-22T19:04:53Z',
    ...overrides,
  };
}

function apiJob(name: string, overrides: Record<string, unknown> = {}) {
  return { name, status: 'completed', conclusion: 'success', ...overrides };
}

function allJobs() {
  return REQUIRED_QUALIFICATION_JOBS.map((name) => apiJob(name));
}

function isRunsUrl(url: URL): boolean {
  return url.pathname.endsWith(`/actions/workflows/${EVIDENCE_WORKFLOW}/runs`);
}

function isJobsUrl(url: URL, runId: number): boolean {
  return url.pathname.endsWith(`/actions/runs/${runId}/jobs`);
}

function makeFetch(
  handler: (url: URL, init: { headers: Record<string, string> }) => Response,
): FetchLike {
  return (url, init) => Promise.resolve(handler(new URL(url), init));
}

function options(fetchImpl: FetchLike) {
  return { repository: REPO, candidateSha: SHA, token: TOKEN, fetchImpl };
}

test('qualificationJobFailures requires all nine instances completed/success with no extras', () => {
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

test('findQualificationEvidence returns the matching run id/url after all nine jobs succeed', async () => {
  const requests: URL[] = [];
  const headersSeen: Record<string, string>[] = [];
  const fetchImpl = makeFetch((url, init) => {
    requests.push(url);
    headersSeen.push(init.headers);
    if (isRunsUrl(url)) {
      return jsonResponse({ total_count: 1, workflow_runs: [apiRun(PASSING_RUN)] });
    }
    if (isJobsUrl(url, PASSING_RUN)) {
      expect(url.searchParams.get('filter')).toBe('latest');
      expect(url.searchParams.get('per_page')).toBe('100');
      return jsonResponse({ total_count: 9, jobs: allJobs() });
    }
    throw new Error(`unexpected URL ${url}`);
  });

  const evidence = await findQualificationEvidence(options(fetchImpl));
  expect(evidence).toEqual({
    runId: PASSING_RUN,
    runUrl: `https://github.com/${REPO}/actions/runs/${PASSING_RUN}`,
    runAttempt: 1,
    jobs: [...REQUIRED_QUALIFICATION_JOBS],
  });
  expect(requests).toHaveLength(2);
  const runsRequest = requests[0]!;
  expect(runsRequest.searchParams.get('head_sha')).toBe(SHA);
  expect(runsRequest.searchParams.get('event')).toBe('workflow_dispatch');
  expect(runsRequest.searchParams.get('status')).toBe('completed');
  expect(runsRequest.searchParams.get('per_page')).toBe('100');
  expect(runsRequest.searchParams.get('page')).toBe('1');
  expect(headersSeen[0]?.Authorization).toBe(`Bearer ${TOKEN}`);
  expect(headersSeen[0]?.['X-GitHub-Api-Version']).toBe('2022-11-28');
});

test('findQualificationEvidence refuses cancelled and failed run conclusions', async () => {
  let jobRequests = 0;
  const fetchImpl = makeFetch((url) => {
    if (isRunsUrl(url)) {
      return jsonResponse({
        total_count: 2,
        workflow_runs: [
          apiRun(51142320037, { conclusion: 'cancelled' }),
          apiRun(51141825698, { conclusion: 'failure' }),
        ],
      });
    }
    jobRequests += 1;
    return jsonResponse({ total_count: 0, jobs: [] });
  });
  await expect(findQualificationEvidence(options(fetchImpl))).rejects.toThrow(
    /run 51142320037 concluded cancelled[\s\S]*run 51141825698 concluded failure/u,
  );
  expect(jobRequests).toBe(0);
});

test('a successful run missing a full-qualification leg is refused', async () => {
  const partialJobs = allJobs().filter((job) => job.name !== 'e2e-full (fixture-gates)');
  const fetchImpl = makeFetch((url) => {
    if (isRunsUrl(url)) {
      return jsonResponse({ total_count: 1, workflow_runs: [apiRun(PASSING_RUN)] });
    }
    if (isJobsUrl(url, PASSING_RUN)) return jsonResponse({ total_count: 8, jobs: partialJobs });
    throw new Error(`unexpected URL ${url}`);
  });
  await expect(findQualificationEvidence(options(fetchImpl))).rejects.toThrow(
    'run 51144124707: required CI job instance e2e-full (fixture-gates) is missing',
  );
});

test('findQualificationEvidence tries successful runs newest first and returns the qualifying one', async () => {
  const newer = 51144124708;
  const older = 51144124707;
  const fetchImpl = makeFetch((url) => {
    if (isRunsUrl(url)) {
      return jsonResponse({
        total_count: 2,
        workflow_runs: [
          apiRun(newer, { created_at: '2026-12-22T20:00:00Z' }),
          apiRun(older, { created_at: '2026-12-22T19:00:00Z' }),
        ],
      });
    }
    if (isJobsUrl(url, newer)) {
      return jsonResponse({
        total_count: 9,
        jobs: allJobs().map((job) =>
          job.name === 'bfcache' ? { ...job, conclusion: 'failure' } : job,
        ),
      });
    }
    if (isJobsUrl(url, older)) return jsonResponse({ total_count: 9, jobs: allJobs() });
    throw new Error(`unexpected URL ${url}`);
  });
  await expect(findQualificationEvidence(options(fetchImpl))).resolves.toMatchObject({
    runId: older,
    runUrl: `https://github.com/${REPO}/actions/runs/${older}`,
  });
});

test('findQualificationEvidence paginates runs and finds a qualifying run on a later page', async () => {
  const firstPage = Array.from({ length: 100 }, (_, index) =>
    apiRun(index + 1, { conclusion: 'cancelled' }),
  );
  const pages: string[] = [];
  const fetchImpl = makeFetch((url) => {
    if (isRunsUrl(url)) {
      const page = url.searchParams.get('page') ?? '1';
      pages.push(page);
      return jsonResponse({
        total_count: 101,
        workflow_runs: page === '1' ? firstPage : [apiRun(101)],
      });
    }
    if (isJobsUrl(url, 101)) return jsonResponse({ total_count: 9, jobs: allJobs() });
    throw new Error(`unexpected URL ${url}`);
  });
  await expect(findQualificationEvidence(options(fetchImpl))).resolves.toMatchObject({
    runId: 101,
  });
  expect(pages).toEqual(['1', '2']);
});

test('findQualificationEvidence fails closed on incomplete listings and API errors', async () => {
  const incompleteRuns = makeFetch((url) => {
    const page = new URL(url).searchParams.get('page') ?? '1';
    const count = page === '1' ? 100 : 10;
    return jsonResponse({
      total_count: 150,
      workflow_runs: Array.from({ length: count }, (_, index) =>
        apiRun(Number(page) * 1000 + index, { conclusion: 'failure' }),
      ),
    });
  });
  await expect(findQualificationEvidence(options(incompleteRuns))).rejects.toThrow(
    'workflow run listing is incomplete (110/150)',
  );

  const incompleteJobs = makeFetch((url) => {
    if (isRunsUrl(url)) {
      return jsonResponse({ total_count: 1, workflow_runs: [apiRun(7)] });
    }
    const page = new URL(url).searchParams.get('page') ?? '1';
    const count = page === '1' ? 100 : 10;
    return jsonResponse({
      total_count: 150,
      jobs: Array.from({ length: count }, (_, index) => apiJob(`unexpected-${index}`)),
    });
  });
  await expect(findQualificationEvidence(options(incompleteJobs))).rejects.toThrow(
    'job listing is incomplete (110/150) for run 7',
  );

  const serverError: FetchLike = () =>
    Promise.resolve(new Response('rate limited', { status: 403 }));
  await expect(findQualificationEvidence(options(serverError))).rejects.toThrow(
    `GitHub API workflow runs for ${SHA} failed: HTTP 403 (rate limited)`,
  );

  const invalidJson: FetchLike = () => Promise.resolve(new Response('not json', { status: 200 }));
  await expect(findQualificationEvidence(options(invalidJson))).rejects.toThrow(
    'returned invalid JSON',
  );

  const offline: FetchLike = () => Promise.reject(new Error('socket hang up'));
  await expect(findQualificationEvidence(options(offline))).rejects.toThrow(
    `GitHub API workflow runs for ${SHA} request failed: socket hang up`,
  );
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

test('workflow contract: autoflow-ci qualification jobs and autoflow-release guard stay aligned', () => {
  interface WorkflowJob {
    needs?: string | string[];
    if?: string;
    env?: Record<string, string>;
    strategy?: { matrix?: { leg?: unknown } };
    steps?: Array<{ run?: string; env?: Record<string, string> }>;
  }
  interface Workflow {
    on?: { workflow_dispatch?: { inputs?: Record<string, unknown> } };
    jobs?: Record<string, WorkflowJob>;
  }
  const readWorkflow = (name: string): Workflow =>
    parse(
      readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8'),
    ) as Workflow;

  const ci = readWorkflow('autoflow-ci.yml');
  const ciJobs = ci.jobs ?? {};
  expect(ci.on?.workflow_dispatch?.inputs?.full_qualification).toBeDefined();
  expect(ci.on?.workflow_dispatch?.inputs?.expected_sha).toBeDefined();
  expect(ciJobs['e2e-full']?.strategy?.matrix?.leg).toEqual(['site-e2e', 'fixture-gates']);
  for (const id of [
    'sha-guard',
    'lint',
    'test',
    'e2e',
    'pack',
    'e2e-full',
    'bfcache',
    'fresh-install',
  ]) {
    expect(ciJobs[id], `autoflow-ci job ${id} must exist`).toBeDefined();
  }
  const instances: string[] = [];
  for (const [id, job] of Object.entries(ciJobs)) {
    const legs = job.strategy?.matrix?.leg;
    if (legs === undefined) {
      instances.push(id);
      continue;
    }
    expect(Array.isArray(legs), `${id} must list literal matrix legs`).toBe(true);
    for (const leg of legs as unknown[]) instances.push(`${id} (${String(leg)})`);
  }
  expect(instances.sort()).toEqual([...REQUIRED_QUALIFICATION_JOBS].sort());

  const release = readWorkflow('autoflow-release.yml');
  const guard = release.jobs?.['qualification-guard'];
  expect(guard, 'qualification-guard job must exist').toBeDefined();
  expect(guard?.needs).toEqual(['dispatch-guard']);
  const guardInvocation = (guard?.steps ?? []).find((step) =>
    step.run?.includes('tools/release/qualification-evidence.ts'),
  );
  expect(guardInvocation, 'qualification-guard must run qualification-evidence.ts').toBeDefined();
  expect(guardInvocation?.env?.CANDIDATE_SHA).toBe('${{ github.sha }}');
  expect(guardInvocation?.env?.GH_TOKEN ?? guardInvocation?.env?.GITHUB_TOKEN).toBe(
    '${{ github.token }}',
  );
  const releaseJob = release.jobs?.release;
  const needs = Array.isArray(releaseJob?.needs)
    ? releaseJob.needs
    : releaseJob?.needs
      ? [releaseJob.needs]
      : [];
  expect(needs).toContain('qualification-guard');
  expect(releaseJob?.if).toContain("needs.qualification-guard.result == 'success'");
});

import { expect, test } from 'vitest';
import { CI_BASE_LISTING, CI_RUN_INSTANCES } from '../repo/ci-qualification.ts';
import { collectCiEvidence } from './evidence-bind-collect.ts';
import type { CiJob, CiRun } from './evidence-bind-contract.ts';

const SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);

function run(id: number, overrides: Partial<CiRun> = {}): CiRun {
  return {
    id,
    attempt: 1,
    status: 'completed',
    conclusion: 'success',
    event: 'push',
    headBranch: 'main',
    headSha: SHA,
    createdAt: '2026-12-10T10:00:00Z',
    ...overrides,
  };
}

const base = CI_BASE_LISTING.map((job) => ({ ...job, status: 'completed' }));
const full = CI_RUN_INSTANCES.map((name) => ({
  name,
  conclusion: 'success',
  status: 'completed',
}));

function splitEvidence() {
  const main = run(1);
  const qualification = run(2, { event: 'workflow_dispatch' });
  const newerBase = run(3, {
    event: 'workflow_dispatch',
    createdAt: '2026-12-10T12:00:00Z',
  });
  const runs = [main, qualification, newerBase];
  const listings = new Map<number, CiJob[]>([
    [main.id, base],
    [qualification.id, full],
    [newerBase.id, base],
  ]);
  const source = {
    listWorkflowRuns: () => Promise.resolve(runs),
    getRun: (id: number) => Promise.resolve(runs.find((entry) => entry.id === id) ?? null),
    listJobs: (id: number) => {
      const jobs = listings.get(id);
      return Promise.resolve(jobs ? { jobs, totalCount: jobs.length } : null);
    },
  };
  return { source, main, qualification, newerBase, listings };
}

test('Full dispatch pairs with a same-SHA Base main push and skips a newer valid Base dispatch', async () => {
  const { source, main, qualification, newerBase } = splitEvidence();
  const proof = await collectCiEvidence(source, SHA);
  expect(proof.qualificationRun?.id).toBe(qualification.id);
  expect(proof.mainPushRunId).toBe(main.id);
  expect(proof.refusals).toEqual([]);
  expect(proof.skips).toEqual([]);
  expect(proof.notes).toEqual([
    `CI run ${newerBase.id} is Base-only evidence; continuing to look for Full qualification`,
  ]);
});

test.each([{ conclusion: 'failure' }, { headSha: OTHER_SHA }, { headBranch: 'feature' }])(
  'Full dispatch requires a successful exact-SHA main push when the only push has %j',
  async (overrides) => {
    const { source, main } = splitEvidence();
    Object.assign(main, overrides);
    const proof = await collectCiEvidence(source, SHA);
    expect(proof.refusals).toContain(`no successful push/main CI evidence recorded for ${SHA}`);
  },
);

test.each(['failure', 'malformed listing'])(
  'newer dispatch with %s blocks older Full qualification',
  async (kind) => {
    const { source, newerBase, listings } = splitEvidence();
    if (kind === 'failure') newerBase.conclusion = 'failure';
    else
      listings.set(
        newerBase.id,
        base.filter((job) => job.name !== 'sha-guard'),
      );
    const proof = await collectCiEvidence(source, SHA);
    expect(proof.qualificationRun).toBeNull();
    expect(proof.refusals.join('\n')).toContain(
      kind === 'failure' ? 'concluded failure' : 'sha-guard is missing',
    );
  },
);

test.each([{ attempt: 2 }, { event: 'pull_request' }, { headBranch: 'feature' }])(
  'a run detail for a different listed identity refuses before checking its jobs %j',
  async (overrides) => {
    const { source, newerBase } = splitEvidence();
    const proof = await collectCiEvidence(
      {
        ...source,
        getRun: () => Promise.resolve({ ...newerBase, ...overrides }),
        listJobs: () => Promise.reject(new Error('jobs should remain unread')),
      },
      SHA,
    );
    expect(proof.qualificationRun).toBeNull();
    expect(proof.refusals).toContain(
      `CI run ${newerBase.id} detail is bound to ${SHA}; expected the listed exact-SHA run and attempt for ${SHA}`,
    );
  },
);

test.each([
  ['ETIMEDOUT', 'skips', 'offline'],
  ['error connecting to api.github.com', 'skips', 'offline'],
  ['request to https://registry.npmjs.org failed', 'refusals', 'unavailable'],
  ['HTTP 403', 'refusals', 'unavailable'],
] as const)(
  'classifies a GitHub query failure %s without qualifying',
  async (error, key, reason) => {
    const { source } = splitEvidence();
    const proof = await collectCiEvidence(
      { ...source, listWorkflowRuns: () => Promise.reject(new Error(error)) },
      SHA,
    );
    expect(proof.qualificationRun).toBeNull();
    expect(proof[key]).toEqual([`CI runs: ${reason}: ${error}`]);
    expect(proof[key === 'skips' ? 'refusals' : 'skips']).toEqual([]);
  },
);

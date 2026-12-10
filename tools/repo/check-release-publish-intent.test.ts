/**
 * check-release-publish-intent.test.ts — the explicit-release-intent matrix
 * as a vitest (Q-Release, WP3), so it runs in the normal test/check gates
 * (the `tools` vitest project: root `test`, the CI test job's
 * `vitest run --project tools`, and the release train's coverage run).
 *
 * The harness itself lives in check-release-publish-intent.ts: it evaluates
 * the release workflow's trigger surface + guard conditions and executes its
 * extracted shell steps against a fake gh/npm, with no real publish, tag or
 * GitHub Release. This file asserts the full negative matrix behaves as
 * required, and — for the RED half of the proof — that mutated copies of the
 * workflow (a re-introduced `workflow_run` trigger, a publish-implying
 * operation default, a skipped-gate bypass) are detected, i.e. the harness
 * genuinely fails when the invariant is broken.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { expect, test } from 'vitest';
import {
  DEFAULT_CI_WORKFLOW,
  DEFAULT_RELEASE_WORKFLOW,
  runMatrix,
  type ScenarioOutcome,
} from './check-release-publish-intent.ts';

function failures(outcomes: ScenarioOutcome[]): string[] {
  return outcomes
    .filter((outcome) => !outcome.ok)
    .map(
      (outcome) =>
        `${outcome.id}: expected ${outcome.expectation}, observed ${outcome.observed} — ${outcome.detail}`,
    );
}

function expectRejectedMutation(
  workflow: 'release' | 'ci',
  scenarioId: string,
  detail: string,
  mutate: (text: string) => string,
): void {
  const source = workflow === 'ci' ? DEFAULT_CI_WORKFLOW : DEFAULT_RELEASE_WORKFLOW;
  const original = readFileSync(source, 'utf8');
  const mutated = mutate(original);
  expect(mutated, 'the mutation must actually change the workflow text').not.toEqual(original);
  const dir = mkdtempSync(join(tmpdir(), 'oe-intent-mutation-'));
  try {
    const path = join(dir, basename(source));
    writeFileSync(path, mutated);
    const paths = workflow === 'ci' ? { ciPath: path } : { releasePath: path };
    const outcomes = runMatrix(paths, scenarioId);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({
      id: scenarioId,
      ok: false,
      detail: expect.stringContaining(detail),
    });
    expect(outcomes[0]?.observed).not.toBe('HARNESS ERROR');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a focused matrix rejects an unknown scenario', () => {
  expect(() => runMatrix({}, 'unknown-guard')).toThrow('unknown scenario "unknown-guard"');
});

test('release publish intent: the full negative matrix behaves as required', () => {
  const outcomes = runMatrix();
  // The matrix covers the owner-policy rows, the exact qualification-identity
  // negative rows (missing/duplicated/unexpected instance, partial listing,
  // non-success sha-guard), the always() read-back forensics and the shared
  // contract/CI-workflow agreement.
  expect(outcomes.length).toBeGreaterThanOrEqual(16);
  expect(failures(outcomes)).toEqual([]);
});

test('harness goes red when a workflow_run trigger is re-introduced', () => {
  expectRejectedMutation(
    'release',
    'push-merge-ci-success-never-publish',
    'release triggers',
    (text) =>
      text.replace(
        /^on:$/mu,
        'on:\n  workflow_run:\n    workflows: [AutoFlow CI]\n    types: [completed]',
      ),
  );
});

test('harness goes red when the operation input defaults to publish', () => {
  expectRejectedMutation(
    'release',
    'operation-missing-or-unknown-is-refused',
    'operation must not declare a default',
    (text) =>
      text.replace(
        '        required: true\n        type: choice\n',
        '        required: true\n        type: choice\n        default: publish\n',
      ),
  );
});

test('harness goes red when a skipped-gate bypass is re-introduced', () => {
  expectRejectedMutation(
    'release',
    'manual-publish-with-failed-release-gate-is-refused',
    "the release job still carries a `result == 'skipped'` bypass",
    (text) =>
      text.replace(
        "needs.release-gate.result == 'success'",
        "(needs.release-gate.result == 'success' || needs.release-gate.result == 'skipped')",
      ),
  );
});

test('harness goes red when ci-evidence stops invoking the shared evidence guard', () => {
  expectRejectedMutation(
    'release',
    'qualification-contract-single-definition-matches-ci',
    'must run the shared evidence binder guard',
    (text) => text.replace('tools/release/verify-publish-ci.ts', 'tools/release/other-ci-check.ts'),
  );
});

test('harness goes red when the CI workflow grows a matrix leg', () => {
  expectRejectedMutation(
    'ci',
    'qualification-contract-single-definition-matches-ci',
    'extra-leg',
    (text) =>
      text.replace('leg: [site-e2e, fixture-gates]', 'leg: [site-e2e, fixture-gates, extra-leg]'),
  );
});

test('harness goes red when the registry-state upload points at a different file', () => {
  expectRejectedMutation(
    'release',
    'post-publish-readback-keeps-always-forensics',
    'must carry only docs/release/release-state.json',
    (text) =>
      text.replace(
        'path: docs/release/release-state.json',
        'path: docs/release/release-state.json.bak',
      ),
  );
});

test('harness goes red when the CI workflow gains a job the contract does not own', () => {
  expectRejectedMutation(
    'ci',
    'qualification-contract-single-definition-matches-ci',
    'rogue',
    (text) =>
      text.replace(
        /^jobs:\n/mu,
        'jobs:\n  rogue:\n    runs-on: ubuntu-latest\n    steps:\n      - run: true\n',
      ),
  );
});

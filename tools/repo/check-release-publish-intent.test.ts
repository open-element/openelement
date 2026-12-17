import { registerScenarios as registerDispatchScenarios } from './release-publish-intent-scenarios-dispatch.ts';
import { registerScenarios as registerContractScenarios } from './release-publish-intent-scenarios-contract.ts';
import {
  type HarnessPaths,
  createIntentHarness,
  type IntentHarness,
} from './release-publish-intent-harness.ts';
import {
  DEFAULT_CI_WORKFLOW,
  DEFAULT_RELEASE_WORKFLOW,
  type ScenarioOutcome,
  evaluateJob,
  jobOf,
  WORKFLOWS_DIR,
  readText,
  type WorkflowDoc,
} from './release-publish-intent-model.ts';
import { expect, test } from 'vitest';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import {
  ciJobsJson,
  runExtractedStep,
  runsJson,
  VERSION,
  fakeEnv,
  readNpmLog,
} from './release-publish-intent-shell.ts';
import { CI_TOTAL_RUN_INSTANCES } from '../lib/ci-qualification.ts';

function registerTriggerScenarios(ctx: IntentHarness): void {
  const { scenario, paths, release, ci, scratch } = ctx;
  scenario('push-merge-ci-success-never-publish', 'NONE', () => {
    const problems: string[] = [];
    const triggersOf = (doc: WorkflowDoc): string[] => Object.keys(doc.on ?? {});
    const releaseTriggers = triggersOf(release.doc);
    if (releaseTriggers.length !== 1 || releaseTriggers[0] !== 'workflow_dispatch') {
      problems.push(`release triggers ${JSON.stringify(releaseTriggers)} != [workflow_dispatch]`);
    }
    const releaseFile = paths.releasePath ?? DEFAULT_RELEASE_WORKFLOW;
    for (const file of readdirSync(WORKFLOWS_DIR)) {
      const path = join(WORKFLOWS_DIR, file);
      if (path === releaseFile) continue;
      const text = readText(path);
      if (/autoflow-release/u.test(text)) problems.push(`${file} references autoflow-release.yml`);
      if (/gh\s+workflow\s+run/u.test(text)) problems.push(`${file} can dispatch another workflow`);
    }
    for (const [name, job] of Object.entries(release.doc.jobs ?? {})) {
      if ((job.if ?? '').includes('workflow_run')) {
        problems.push(`job ${name} reads github.event.workflow_run`);
      }
    }
    const ciTriggers = triggersOf(ci.doc);
    if (!ciTriggers.includes('push') || !ciTriggers.includes('workflow_dispatch')) {
      problems.push(`CI triggers changed unexpectedly: ${JSON.stringify(ciTriggers)}`);
    }
    return {
      observed: problems.length === 0 ? 'NO RELEASE PATH OUTSIDE DISPATCH' : 'REGRESSION',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // ── 2. Full-qualification dispatch cannot publish ───────────────────────
  scenario('full-qualification-dispatch-never-publish', 'NONE', () => {
    const problems: string[] = [];
    const dispatchBlock = (release.doc.on?.workflow_dispatch ?? {}) as {
      inputs?: Record<string, unknown>;
    };
    if (dispatchBlock.inputs?.full_qualification !== undefined) {
      problems.push('release must not accept a full_qualification input');
    }
    if (/autoflow-release|workflow_run/u.test(ci.text)) {
      problems.push('CI references the release workflow or workflow_run');
    }
    const releaseJob = jobOf(release.doc, 'release');
    const baseContext = {
      'github.event_name': 'workflow_dispatch',
      'inputs.operation': 'publish',
      'needs.dispatch-guard.result': 'success',
      'needs.release-gate.result': 'success',
    };
    if (!evaluateJob(releaseJob, baseContext)) {
      problems.push('release job does not run under an all-green publish dispatch');
    }
    if (evaluateJob(releaseJob, { ...baseContext, 'inputs.operation': '' })) {
      problems.push('release job runs without an explicit operation');
    }
    return {
      observed: problems.length === 0 ? 'NO RELEASE PATH FROM A QUALIFICATION' : 'REGRESSION',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // ── 3. CI failure cannot publish (no auto path exists at all) ───────────
  scenario('ci-failure-never-publish', 'NONE', () => {
    const problems: string[] = [];
    const onJson = JSON.stringify(release.doc.on ?? {});
    if (onJson.includes('workflow_run')) problems.push('workflow_run trigger present');
    for (const [name, job] of Object.entries(release.doc.jobs ?? {})) {
      if ((job.if ?? '').includes('workflow_run')) {
        problems.push(`job ${name} still gates on a CI run event`);
      }
    }
    if (release.text.includes('github.event.workflow_run')) {
      problems.push('a workflow_run expression survived');
    }
    return {
      observed: problems.length === 0 ? 'NO AUTO PATH' : 'REGRESSION',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // ── 4. Empty/unknown operation fails closed ─────────────────────────────
  scenario('operation-missing-or-unknown-is-refused', 'DENY', () => {
    const problems: string[] = [];
    const dispatchBlock = (release.doc.on?.workflow_dispatch ?? {}) as {
      inputs?: Record<
        string,
        { default?: unknown; required?: unknown; type?: unknown; options?: unknown }
      >;
    };
    const operationInput = dispatchBlock.inputs?.operation;
    if (!operationInput) problems.push('no operation input declared');
    else {
      if (operationInput.required !== true) problems.push('operation must be required');
      if (operationInput.type !== 'choice') problems.push('operation must be a choice input');
      if (
        !Array.isArray(operationInput.options) ||
        operationInput.options.join(',') !== 'repoint,publish'
      ) {
        problems.push(
          `operation options must be exactly repoint,publish, got ${JSON.stringify(operationInput.options)}`,
        );
      }
      if ('default' in operationInput) {
        problems.push('operation must not declare a default');
      }
      if ((operationInput.options as unknown[])[0] === 'publish') {
        problems.push('the initial choice must not be publish');
      }
    }
    for (const operation of ['', 'deploy', 'PUBLISH', '  ']) {
      const run = runExtractedStep(
        release.doc,
        'dispatch-guard',
        'Require an explicit',
        { OPERATION: operation },
        { cwd: scratch },
      );
      if (run.status === 0) problems.push(`operation '${operation}' was accepted`);
    }
    for (const operation of ['publish', 'repoint']) {
      const run = runExtractedStep(
        release.doc,
        'dispatch-guard',
        'Require an explicit',
        { OPERATION: operation },
        { cwd: scratch },
      );
      if (run.status !== 0) problems.push(`operation '${operation}' was refused`);
    }
    return {
      observed: problems.length === 0 ? 'DENY (guard exit 1)' : 'NOT DENIED',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });
}

function registerRegistryScenarios(ctx: IntentHarness): void {
  const { scenario, release, scratch, bin, ghDir } = ctx;

  // ── 10. Repoint to an existing version: dist-tag writes only ────────────
  scenario('manual-repoint-existing-version-repoints-only', 'REPOINT_ONLY', () => {
    const problems: string[] = [];
    const repointJob = jobOf(release.doc, 'repoint');
    for (const step of repointJob.steps ?? []) {
      const body = step.run ?? '';
      if (/\bnpm\s+publish\b|publish:npm|--provenance\b/u.test(body)) {
        problems.push(`repoint step "${step.name}" can publish`);
      }
      if (/\bgh\s+release\b/u.test(body))
        problems.push(`repoint step "${step.name}" can create a Release`);
      if (/\bgit\s+tag\b/u.test(body))
        problems.push(`repoint step "${step.name}" can create a tag`);
    }
    const publishContext = {
      'github.event_name': 'workflow_dispatch',
      'inputs.operation': 'publish',
      'needs.dispatch-guard.result': 'success',
    };
    if (evaluateJob(repointJob, publishContext))
      problems.push('repoint runs under operation=publish');
    bin.setNpm({ present: ['router', 'ui'] });
    writeFileSync(bin.logPath, '');
    const run = runExtractedStep(
      release.doc,
      'repoint',
      'Re-point the channel tag',
      { OPERATION: 'repoint', TAG: 'alpha', INPUT_VERSION: VERSION, INPUT_PACKAGES: 'router,ui' },
      { cwd: scratch, pathPrefix: bin.dir, extraEnv: fakeEnv(bin, ghDir) },
    );
    if (run.status !== 0) problems.push(`a valid repoint was refused: ${run.stderr.trim()}`);
    const log = readNpmLog(bin).trim().split('\n').filter(Boolean);
    const expected = [
      `dist-tag add @openelement/router@${VERSION} alpha`,
      `dist-tag add @openelement/ui@${VERSION} alpha`,
    ];
    if (JSON.stringify(log.sort()) !== JSON.stringify(expected.sort())) {
      problems.push(`repoint issued unexpected registry writes: ${JSON.stringify(log)}`);
    }
    return {
      observed: problems.length === 0 ? 'REPOINT ONLY (dist-tag writes)' : 'NOT SEPARATED',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // ── 11. Repoint to a nonexistent version is refused before any write ────
  scenario('manual-repoint-nonexistent-version-is-refused', 'DENY', () => {
    const problems: string[] = [];
    for (const [label, options] of [
      ['absent version', { present: ['router'], absent: ['ui'] }],
      ['unverifiable query', { present: ['router'], error: ['ui'] }],
      ['mismatched registry answer', { present: ['router'], mismatch: ['ui'] }],
    ] as const) {
      bin.setNpm(options);
      writeFileSync(bin.logPath, '');
      const run = runExtractedStep(
        release.doc,
        'repoint',
        'Re-point the channel tag',
        { OPERATION: 'repoint', TAG: 'alpha', INPUT_VERSION: VERSION, INPUT_PACKAGES: 'router,ui' },
        { cwd: scratch, pathPrefix: bin.dir, extraEnv: fakeEnv(bin, ghDir) },
      );
      if (run.status === 0) problems.push(`${label} was accepted`);
      if (readNpmLog(bin).trim() !== '') problems.push(`${label} still wrote a dist-tag`);
    }
    bin.setNpm({ present: ['router', 'ui'] });
    writeFileSync(bin.logPath, '');
    const missingInputs = runExtractedStep(
      release.doc,
      'repoint',
      'Re-point the channel tag',
      { OPERATION: 'repoint', TAG: 'alpha', INPUT_VERSION: VERSION, INPUT_PACKAGES: '' },
      { cwd: scratch, pathPrefix: bin.dir, extraEnv: fakeEnv(bin, ghDir) },
    );
    if (missingInputs.status === 0)
      problems.push('a repoint without a package subset was accepted');
    if (readNpmLog(bin).trim() !== '') problems.push('a refused repoint still wrote a dist-tag');
    return {
      observed: problems.length === 0 ? 'DENY (no side effect)' : 'NOT DENIED',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });
  // ── 12. Registry query errors are never read as "not yet published" ─────
  scenario('registry-error-is-never-absent', 'DENY', () => {
    const problems: string[] = [];
    for (const failure of ['error', 'forbidden'] as const) {
      bin.setNpm({ present: ['router'], [failure]: ['ui'] });
      writeFileSync(bin.logPath, '');
      const repointRun = runExtractedStep(
        release.doc,
        'repoint',
        'Re-point the channel tag',
        {
          OPERATION: 'repoint',
          TAG: 'alpha',
          INPUT_VERSION: VERSION,
          INPUT_PACKAGES: 'router,ui',
        },
        { cwd: scratch, pathPrefix: bin.dir, extraEnv: fakeEnv(bin, ghDir) },
      );
      if (repointRun.status === 0)
        problems.push(`repoint accepted an unverifiable registry answer (${failure})`);
      if (readNpmLog(bin).trim() !== '')
        problems.push(`repoint wrote a dist-tag after a query ${failure}`);
    }
    return {
      observed: problems.length === 0 ? 'DENY (error/E403 ≠ absent)' : 'NOT DENIED',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });
}

function registerEvidenceScenarios(ctx: IntentHarness): void {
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
        marker: 'is missing',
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
        marker: 'outside the qualification contract',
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

function runMatrix(paths: HarnessPaths = {}, scenarioId?: string): ScenarioOutcome[] {
  const harness = createIntentHarness(paths, scenarioId);
  registerTriggerScenarios(harness);
  registerEvidenceScenarios(harness);
  registerDispatchScenarios(harness);
  registerRegistryScenarios(harness);
  registerContractScenarios(harness);
  const outcomes = harness.finish();
  if (scenarioId !== undefined && outcomes.length === 0) {
    throw new Error(`unknown scenario "${scenarioId}"`);
  }
  return outcomes;
}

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

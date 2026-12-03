/**
 * release-publish-intent-harness.ts — the shared execution context of the
 * explicit-release-intent harness (tools/repo/check-release-publish-intent.ts).
 *
 * It owns the per-run fixture state (a scratch git checkout, the fake gh/npm
 * bin and the GH API fixture directory), the scenario registrar that collects
 * the matrix outcomes, and the fixture builders the scenario groups share
 * (evidence run, push run, Base listing, Full listing). The scenario bodies
 * live in the sibling release-publish-intent-scenarios-* modules; the entry
 * module composes them and owns the CLI.
 */

import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CI_BASE_LISTING, CI_QUALIFICATION_JOBS } from './ci-qualification.ts';
import { spawnCommandSync } from './node-command.ts';
import {
  DEFAULT_CI_WORKFLOW,
  DEFAULT_RELEASE_WORKFLOW,
  loadWorkflow,
  type Expectation,
  type ScenarioOutcome,
} from './release-publish-intent-model.ts';
import {
  VERSION,
  ciJobsJson,
  fakeEnv,
  makeFakeBin,
  runExtractedStep,
  runsJson,
  type FakeBin,
  type ShellRun,
} from './release-publish-intent-shell.ts';

export interface HarnessPaths {
  releasePath?: string;
  ciPath?: string;
}

export interface IntentHarness {
  paths: HarnessPaths;
  release: ReturnType<typeof loadWorkflow>;
  ci: ReturnType<typeof loadWorkflow>;
  scratch: string;
  bin: FakeBin;
  ghDir: string;
  headSha: string;
  scenario: (
    id: string,
    expectation: Expectation,
    evaluate: () => { observed: string; ok: boolean; detail?: string },
  ) => void;
  evidenceRun: (
    runs: string,
    run: string | null,
    jobs: string | null,
    candidates?: readonly { id: number; run: string; jobs: string }[],
  ) => ShellRun;
  pushRun: string;
  baseJobsJson: (fixture?: {
    overrides?: Readonly<Record<string, string>>;
    drop?: readonly string[];
    duplicate?: readonly string[];
    extra?: readonly { name: string; conclusion?: string }[];
  }) => string;
  baseDispatchJobs: () => string;
  expandedHeavySkippedJobs: () => string;
  detectRun: (options: {
    present?: readonly string[];
    absent?: readonly string[];
    error?: readonly string[];
    forbidden?: readonly string[];
    mismatch?: readonly string[];
  }) => ShellRun;
  /** Removes the scratch checkout and returns the collected outcomes. */
  finish: () => ScenarioOutcome[];
}

export function createIntentHarness(paths: HarnessPaths = {}): IntentHarness {
  const release = loadWorkflow(paths.releasePath ?? DEFAULT_RELEASE_WORKFLOW);
  const ci = loadWorkflow(paths.ciPath ?? DEFAULT_CI_WORKFLOW);
  const scratch = mkdtempSync(join(tmpdir(), 'oe-release-intent-'));
  spawnCommandSync('git', { args: ['init', '-q'], cwd: scratch });
  spawnCommandSync('git', {
    args: [
      '-c',
      'user.email=harness@example.com',
      '-c',
      'user.name=harness',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'harness',
    ],
    cwd: scratch,
  });
  const headShaResult = spawnCommandSync('git', { args: ['rev-parse', 'HEAD'], cwd: scratch });
  const headSha = new TextDecoder().decode(headShaResult.stdout).trim();
  const bin = makeFakeBin(scratch);
  const ghDir = join(scratch, 'fake-gh');

  const outcomes: ScenarioOutcome[] = [];
  const scenario = (
    id: string,
    expectation: Expectation,
    evaluate: () => { observed: string; ok: boolean; detail?: string },
  ): void => {
    try {
      const { observed, ok, detail } = evaluate();
      outcomes.push({ id, expectation, observed, ok, detail: detail ?? '' });
    } catch (error) {
      outcomes.push({
        id,
        expectation,
        observed: 'HARNESS ERROR',
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const evidenceRun = (
    runs: string,
    run: string | null,
    jobs: string | null,
    candidates: readonly { id: number; run: string; jobs: string }[] = [],
  ): ShellRun => {
    // Per-run fixtures model a SHA with several evidence runs (the production
    // candidate selector probes them in order). Shared run.json/jobs.json stay
    // the single-run fixture the older scenarios use.
    for (const file of readdirSync(ghDir)) {
      if (/^(?:run|jobs)-\d+\.json$/u.test(file)) rmSync(join(ghDir, file));
    }
    writeFileSync(join(ghDir, 'runs.json'), runs);
    for (const candidate of candidates) {
      writeFileSync(join(ghDir, `run-${candidate.id}.json`), candidate.run);
      writeFileSync(join(ghDir, `jobs-${candidate.id}.json`), candidate.jobs);
    }
    if (run !== null) writeFileSync(join(ghDir, 'run.json'), run);
    if (jobs !== null) writeFileSync(join(ghDir, 'jobs.json'), jobs);
    return runExtractedStep(
      release.doc,
      'ci-evidence',
      'Discover the AutoFlow CI evidence',
      {
        GH_TOKEN: 'fake-token',
        REPOSITORY: 'openelement/openelement',
        CANDIDATE_SHA: headSha,
      },
      { cwd: scratch, pathPrefix: bin.dir, extraEnv: fakeEnv(bin, ghDir) },
    );
  };
  const pushRun = runsJson([
    { id: 111, event: 'push', head_branch: 'main', created_at: '2026-10-13T00:00:00Z' },
  ]);
  // The REAL Base listing (ten instances), built from the shared contract:
  // sha-guard + lint/test/e2e/pack success; e2e-full, bfcache,
  // node-serve-smoke, packed-consumer-matrix and fresh-install appear ONCE by
  // bare job ID, skipped, because a job skipped by its job-level `if:` never
  // expands its matrix. A 13-instance listing with eight expanded heavy legs is
  // NOT a real Base run and must be refused as malformed, not skipped.
  const baseJobsJson = (
    fixture: {
      overrides?: Readonly<Record<string, string>>;
      drop?: readonly string[];
      duplicate?: readonly string[];
      extra?: readonly { name: string; conclusion?: string }[];
    } = {},
  ): string => {
    const jobs: Array<{ name: string; conclusion: string }> = [];
    for (const entry of CI_BASE_LISTING) {
      if (fixture.drop?.includes(entry.name)) continue;
      jobs.push({
        name: entry.name,
        conclusion: fixture.overrides?.[entry.name] ?? entry.conclusion,
      });
    }
    for (const name of fixture.duplicate ?? []) {
      const source = jobs.find((job) => job.name === name);
      if (source) jobs.push({ ...source });
    }
    for (const entry of fixture.extra ?? []) {
      jobs.push({ name: entry.name, conclusion: entry.conclusion ?? 'success' });
    }
    return JSON.stringify({ total_count: jobs.length, jobs });
  };
  const baseDispatchJobs = (): string => baseJobsJson();
  // The old, wrong fixture shape: all thirteen Full instances present with the
  // eight expanded heavy legs marked skipped. Retained only as a negative: it
  // is not what GitHub lists for a Base run.
  const expandedHeavySkippedJobs = (): string => {
    const heavy = CI_QUALIFICATION_JOBS.filter((job) => job.lane === 'heavy').flatMap(
      (job) => job.instances,
    );
    return ciJobsJson({ overrides: Object.fromEntries(heavy.map((name) => [name, 'skipped'])) });
  };

  const detectRun = (options: {
    present?: readonly string[];
    absent?: readonly string[];
    error?: readonly string[];
    forbidden?: readonly string[];
    mismatch?: readonly string[];
  }): ShellRun => {
    bin.setNpm(options);
    return runExtractedStep(
      release.doc,
      'release',
      'Detect the per-package publish set',
      { VERSION, INPUT_PACKAGES: '' },
      { cwd: scratch, pathPrefix: bin.dir, extraEnv: fakeEnv(bin, ghDir) },
    );
  };

  return {
    paths,
    release,
    ci,
    scratch,
    bin,
    ghDir,
    headSha,
    scenario,
    evidenceRun,
    pushRun,
    baseJobsJson,
    baseDispatchJobs,
    expandedHeavySkippedJobs,
    detectRun,
    finish: () => {
      rmSync(scratch, { recursive: true, force: true });
      return outcomes;
    },
  };
}

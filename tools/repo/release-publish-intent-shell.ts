/**
 * release-publish-intent-shell.ts — the extracted-step runtime of the
 * explicit-release-intent harness (tools/repo/check-release-publish-intent.ts).
 *
 * It executes the shell steps extracted from the release workflow under a fake
 * `gh`/`npm` on PATH (real jq/sed remain present) and builds the GitHub API
 * fixtures those steps read. Nothing here publishes, tags or opens a Release:
 * the fake binaries record what the step asked for and answer from the fixture.
 */

import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import process from 'node:process';
import { spawnCommandSync } from './node-command.ts';
import { CI_RUN_INSTANCES } from './ci-qualification.ts';
import { jobOf, repoRoot, stepOf, type WorkflowDoc } from './release-publish-intent-model.ts';

// ---------------------------------------------------------------------------
// Extracted-step execution (fake `gh`/`npm` on PATH, real jq/sed present)
// ---------------------------------------------------------------------------

export interface ShellRun {
  status: number;
  stdout: string;
  stderr: string;
  output: string;
}

const EXTRACTED_STEP_SCRATCH_FILES = [
  'ci-runs.json',
  'ci-run.json',
  'ci-jobs.json',
  'ci-qualification.json',
  'disttag-${PKG}.log',
];

export function runShellScript(
  script: string,
  options: { cwd: string; env: Record<string, string>; pathPrefix?: string },
): ShellRun {
  const dir = mkdtempSync(join(options.cwd, 'oe-intent-step-'));
  const scriptPath = join(dir, 'step.sh');
  const outputPath = join(dir, 'github-output.txt');
  try {
    // GitHub gives each job its own /tmp. Concurrent local matrices share it.
    // Rebase the extracted steps' known scratch filenames within their fixture.
    let isolatedScript = script;
    for (const name of EXTRACTED_STEP_SCRATCH_FILES) {
      isolatedScript = isolatedScript.replaceAll(`/tmp/${name}`, `./${basename(dir)}/${name}`);
    }
    writeFileSync(scriptPath, `${isolatedScript}\n`);
    writeFileSync(outputPath, '');
    const env: Record<string, string> = {
      ...options.env,
      GITHUB_OUTPUT: outputPath,
      GITHUB_REPOSITORY: 'openelement/openelement',
      // GitHub supplies this path for the qualification-contract CLI.
      GITHUB_WORKSPACE: repoRoot,
      PATH: `${options.pathPrefix ? `${options.pathPrefix}:` : ''}${process.env.PATH ?? ''}`,
      TMPDIR: dir,
    };
    // GitHub's default Linux shell is `bash -e {0}`.
    const result = spawnCommandSync('bash', {
      args: ['-e', scriptPath],
      cwd: options.cwd,
      env,
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
    });
    return {
      status: result.code,
      stdout: new TextDecoder().decode(result.stdout),
      stderr: new TextDecoder().decode(result.stderr),
      output: readFileSync(outputPath, 'utf8'),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function runExtractedStep(
  doc: WorkflowDoc,
  jobName: string,
  stepFragment: string,
  values: Record<string, string>,
  options: { cwd: string; pathPrefix?: string; extraEnv?: Record<string, string> },
): ShellRun {
  const step = stepOf(jobOf(doc, jobName), stepFragment);
  const env: Record<string, string> = {};
  for (const key of Object.keys(step.env ?? {})) {
    const value = values[key];
    if (value === undefined) {
      throw new Error(
        `harness: step "${step.name}" reads env ${key} with no scenario value (fail closed)`,
      );
    }
    env[key] = value;
  }
  return runShellScript(step.run ?? '', {
    cwd: options.cwd,
    env: { ...env, ...options.extraEnv },
    ...(options.pathPrefix ? { pathPrefix: options.pathPrefix } : {}),
  });
}

const FAKE_GH = `#!/usr/bin/env bash
set -euo pipefail
args="$*"
case "$args" in
  *jobs*)
    run_id=$(printf '%s' "$args" | sed -E 's#.*/actions/runs/([0-9]+)/jobs.*#\\1#')
    if [ -f "\${FAKE_GH_DIR}/jobs-\${run_id}.json" ]; then
      cat "\${FAKE_GH_DIR}/jobs-\${run_id}.json"
    else
      cat "\${FAKE_GH_DIR}/jobs.json"
    fi ;;
  *actions/runs/*)
    run_id=$(printf '%s' "$args" | sed -E 's#.*/actions/runs/([0-9]+).*#\\1#')
    if [ -f "\${FAKE_GH_DIR}/run-\${run_id}.json" ]; then
      cat "\${FAKE_GH_DIR}/run-\${run_id}.json"
    else
      cat "\${FAKE_GH_DIR}/run.json"
    fi ;;
  *workflows/autoflow-ci.yml/runs*) cat "\${FAKE_GH_DIR}/runs.json" ;;
  *) echo "fake gh: unexpected invocation: $args" >&2; exit 2 ;;
esac
`;

const FAKE_NPM = `#!/usr/bin/env bash
set -u
in_list() {
  case " $2 " in
    *" $1 "*) return 0 ;;
    *) return 1 ;;
  esac
}
if [ "$1" = "view" ]; then
  spec="$2"
  pkg=$(printf '%s' "$spec" | sed -E 's#^@openelement/([^@]+)@.*#\\1#')
  ver=$(printf '%s' "$spec" | sed -E 's#^@openelement/[^@]+@##')
  if in_list "$pkg" "\${FAKE_NPM_MISMATCH:-}"; then
    printf '%s\\n' "\${ver}-other"; exit 0
  fi
  if in_list "$pkg" "\${FAKE_NPM_PRESENT:-}"; then
    printf '%s\\n' "$ver"; exit 0
  fi
  if in_list "$pkg" "\${FAKE_NPM_FORBIDDEN:-}"; then
    echo "npm error code E403" >&2
    echo "npm error 403 Forbidden - GET https://registry.npmjs.org/@openelement%2f$pkg" >&2
    exit 1
  fi
  if in_list "$pkg" "\${FAKE_NPM_ERROR:-}"; then
    echo "npm error code ENOTFOUND" >&2
    echo "npm error network request to https://registry.npmjs.org/@openelement/$pkg failed" >&2
    exit 1
  fi
  if in_list "$pkg" "\${FAKE_NPM_ABSENT:-}"; then
    echo "npm error code E404" >&2
    echo "npm error 404 Not Found - GET https://registry.npmjs.org/@openelement%2f$pkg - Not found" >&2
    exit 1
  fi
  echo "fake npm: unexpected view spec $spec" >&2
  exit 3
fi
if [ "$1" = "dist-tag" ] && [ "$2" = "add" ]; then
  printf 'dist-tag add %s %s\\n' "$3" "$4" >> "\${FAKE_NPM_LOG:?}"
  exit 0
fi
echo "fake npm: unexpected invocation: $*" >&2
exit 2
`;

export function writeExecutable(path: string, content: string): void {
  writeFileSync(path, content);
  chmodSync(path, 0o755);
}

export interface FakeBin {
  dir: string;
  npmPresent: string[];
  npmAbsent: string[];
  npmError: string[];
  npmForbidden: string[];
  npmMismatch: string[];
  logPath: string;
  setNpm(options: {
    present?: readonly string[];
    absent?: readonly string[];
    error?: readonly string[];
    forbidden?: readonly string[];
    mismatch?: readonly string[];
  }): void;
}

export function makeFakeBin(root: string): FakeBin {
  const dir = join(root, 'fake-bin');
  const ghDir = join(root, 'fake-gh');
  const npmLog = join(root, 'fake-npm.log');
  mkdirSync(dir, { recursive: true });
  mkdirSync(ghDir, { recursive: true });
  writeExecutable(join(dir, 'gh'), FAKE_GH);
  writeExecutable(join(dir, 'npm'), FAKE_NPM);
  return {
    dir,
    npmPresent: [],
    npmAbsent: [],
    npmError: [],
    npmForbidden: [],
    npmMismatch: [],
    logPath: npmLog,
    setNpm(options) {
      this.npmPresent = [...(options.present ?? [])];
      this.npmAbsent = [...(options.absent ?? [])];
      this.npmError = [...(options.error ?? [])];
      this.npmForbidden = [...(options.forbidden ?? [])];
      this.npmMismatch = [...(options.mismatch ?? [])];
    },
  };
}

export function fakeEnv(bin: FakeBin, ghDir: string): Record<string, string> {
  return {
    FAKE_GH_DIR: ghDir,
    FAKE_NPM_LOG: bin.logPath,
    FAKE_NPM_PRESENT: bin.npmPresent.join(' '),
    FAKE_NPM_ABSENT: bin.npmAbsent.join(' '),
    FAKE_NPM_ERROR: bin.npmError.join(' '),
    FAKE_NPM_FORBIDDEN: bin.npmForbidden.join(' '),
    FAKE_NPM_MISMATCH: bin.npmMismatch.join(' '),
  };
}

export function readNpmLog(bin: FakeBin): string {
  try {
    return readFileSync(bin.logPath, 'utf8');
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Scenario fixtures
// ---------------------------------------------------------------------------

export interface JobsFixture {
  /** Conclusion override keyed by the exact GitHub job-instance name. */
  overrides?: Readonly<Record<string, string>>;
  /** Exact instance names to omit. */
  drop?: readonly string[];
  /** Exact instance names to list a second time. */
  duplicate?: readonly string[];
  /** Extra instances not in the contract. */
  extra?: readonly { name: string; conclusion?: string }[];
  /** Override the API's total_count (for partial-listing fixtures). */
  totalCount?: number;
  /**
   * Instances from a partial "re-run failed jobs" action. Their latest
   * attempt is `run_attempt: 2`; with the workflow's explicit
   * `filter=latest`, the jobs listing still carries exactly one entry per
   * instance (thirteen), so the contract check accepts it. Without the
   * filter, superseded attempts would inflate the listing and the same run
   * would be refused.
   */
  rerun?: readonly string[];
}

export function ciJobsJson(fixture: JobsFixture = {}): string {
  const jobs: Array<{ name: string; conclusion: string; run_attempt?: number }> = [];
  for (const name of CI_RUN_INSTANCES) {
    if (fixture.drop?.includes(name)) continue;
    jobs.push({
      name,
      conclusion: fixture.overrides?.[name] ?? 'success',
      ...(fixture.rerun?.includes(name) ? { run_attempt: 2 } : {}),
    });
  }
  for (const name of fixture.duplicate ?? []) {
    const source = jobs.find((job) => job.name === name);
    if (source) jobs.push({ ...source });
  }
  for (const entry of fixture.extra ?? []) {
    jobs.push({ name: entry.name, conclusion: entry.conclusion ?? 'success' });
  }
  return JSON.stringify({ total_count: fixture.totalCount ?? jobs.length, jobs });
}

export function runsJson(runs: ReadonlyArray<Record<string, string | number>>): string {
  return JSON.stringify({ workflow_runs: runs });
}

export const VERSION = '1.0.0-alpha.15';

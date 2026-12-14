/**
 * Readable fail-closed gate coordinator (1.0 Alpha baseline).
 *
 * Root `gate:*` scripts must not be single-line `&&` chains of dozens of
 * sub-scripts: failures hide mid-chain and no per-step report exists. Gates
 * delegate here with the same member scripts; each member runs as one
 * vp-dispatched task (S3 unified entry) with inherited stdio, and the
 * coordinator prints one PASS/FAIL line with the duration per step. The
 * first failure stops the gate and the process exits 1 (fail-closed); a
 * fully green gate prints the step count and exits 0. This coordinator owns
 * no test logic and no workspace/task resolution of its own — the dispatch
 * argv and executable come from tools/repo/vp-dispatch.ts, and vp resolves
 * the task against the package.json scripts.
 *
 * Usage:
 *   node tools/repo/gate.ts <step> [<step> ...]
 *   node tools/repo/gate.ts --descriptor <name> [--phase <phase>] [--print]
 *
 * A descriptor is a named, phased step list (gate-descriptors.ts). `--print`
 * emits the flattened steps without running them (the equivalence test and
 * local inspection use it); `--phase` restricts the run to one contiguous
 * group. The flattened order is the historical package.json order, so moving a
 * gate onto a descriptor changes no command and reorders no step.
 *
 * A step is either a root script (`typecheck`) or a package-qualified task
 * (`@openelement/www#build`). Bare steps dispatch against the root workspace
 * package; qualified steps must use the exact package NAME — vp resolves by
 * name, and the path-shaped `dir#task` selector form silently no-ops, so
 * parseGateStep rejects it up front. Both parts are restricted to
 * package/task-name characters, so a gate definition cannot smuggle shell
 * composition past review.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { spawnCommand } from './node-command.ts';
import { GATE_DESCRIPTORS, descriptorPhase, descriptorSteps } from './gate-descriptors.ts';
import { vpExecutable, vpTaskArgv } from './vp-dispatch.ts';

export interface GateStepResult {
  name: string;
  ok: boolean;
  durationMs: number;
}

export type GateSpawn = (task: string) => Promise<number>;

export interface GateStep {
  /** Exact package name the task dispatches against; null = root package. */
  pkg: string | null;
  task: string;
}

const STEP_CHARS = /^[A-Za-z0-9:_-]+$/;
const PKG_CHARS = /^[A-Za-z0-9@/._-]+$/;

export function parseGateStep(step: string): GateStep {
  const hash = step.indexOf('#');
  if (hash < 0) {
    if (!STEP_CHARS.test(step)) throw new Error(`gate: invalid task name '${step}'`);
    return { pkg: null, task: step };
  }
  const pkg = step.slice(0, hash);
  const task = step.slice(hash + 1);
  if (!pkg || !PKG_CHARS.test(pkg) || pkg.startsWith('/') || pkg.split('/').includes('..')) {
    throw new Error(`gate: package selector must be an exact package name, got '${pkg}'`);
  }
  if (pkg.includes('/') && !pkg.startsWith('@')) {
    // The path-shaped `dir#task` selector form silently no-ops under vp run:
    // only exact package names are dispatchable, so reject it at parse time
    // instead of letting the gate report a step that never ran.
    throw new Error(
      `gate: '${step}' is a path selector; use the package name form '@scope/name#${task}'`,
    );
  }
  if (!task || !STEP_CHARS.test(task)) throw new Error(`gate: invalid task name '${task}'`);
  return { pkg, task };
}

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

let rootPackage: string | undefined;

/** The root workspace package name a bare step dispatches against. */
function rootPackageName(): string {
  if (rootPackage === undefined) {
    let parsed: { name?: unknown };
    try {
      parsed = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
    } catch (cause) {
      throw new Error('gate: the root package.json is unreadable; bare steps cannot dispatch', {
        cause,
      });
    }
    if (typeof parsed.name !== 'string' || parsed.name === '') {
      throw new Error('gate: the root package.json carries no name; bare steps cannot dispatch');
    }
    rootPackage = parsed.name;
  }
  return rootPackage;
}

export async function runGate(
  steps: string[],
  spawn: GateSpawn = defaultSpawn,
  log: (line: string) => void = console.log,
): Promise<{ ok: boolean; results: GateStepResult[] }> {
  const results: GateStepResult[] = [];
  for (const name of steps) {
    const startedAt = Date.now();
    const code = await spawn(name);
    const result = { name, ok: code === 0, durationMs: Date.now() - startedAt };
    results.push(result);
    log(`${result.ok ? 'PASS' : 'FAIL'} ${name} (${(result.durationMs / 1000).toFixed(1)}s)`);
    if (!result.ok) {
      log(`gate stopped: ${name} failed (${results.length}/${steps.length} steps attempted)`);
      return { ok: false, results };
    }
  }
  log(`gate ok: ${results.length} step(s)`);
  return { ok: true, results };
}

async function defaultSpawn(step: string): Promise<number> {
  let parsed: GateStep;
  try {
    parsed = parseGateStep(step);
  } catch (error) {
    console.error((error as Error).message);
    return 127;
  }
  try {
    const executable = vpExecutable(repoRoot);
    const args = vpTaskArgv(parsed.pkg ?? rootPackageName(), parsed.task).slice(1);
    const status = await spawnCommand(executable, {
      args,
      cwd: repoRoot,
      // Gates never interact: stdin stays closed so an unexpected prompt fails
      // closed instead of hanging (non-interactive invariant).
      stdin: 'null',
      stdout: 'inherit',
      stderr: 'inherit',
    });
    return status.code;
  } catch (error) {
    // A spawn failure (missing binary) is a failed step, not a crash: the
    // gate reports FAIL and stops, exactly like a non-zero task exit.
    console.error(`gate: could not dispatch '${step}': ${(error as Error).message}`);
    return 127;
  }
}

function readFlag(argv: readonly string[], name: string): string | undefined {
  const at = argv.indexOf(name);
  if (at < 0) return undefined;
  const value = argv[at + 1];
  if (value === undefined || value.startsWith('--')) {
    console.error(`gate: ${name} requires a value`);
    process.exit(2);
  }
  return value;
}

// Full CI runs these exact commands in its browser and packed consumer matrices.
export function remainingReleaseSteps(steps: string[], env: NodeJS.ProcessEnv): string[] {
  const sha = env.QUALIFIED_CI_SHA;
  if (sha === undefined) return steps;
  if (
    !/^[0-9a-f]{40}$/u.test(sha) ||
    sha !== env.GITHUB_SHA ||
    sha !== env.RELEASE_CANDIDATE_SHA ||
    env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
    env.GITHUB_REF !== 'refs/heads/main'
  ) {
    throw new Error('Full CI evidence does not match the release candidate');
  }
  const verified = new Set([
    '@openelement/tools-release#consumer:packaged',
    '@openelement/tools-release#consumer:packaged-app',
    '@openelement/tools-release#consumer:packaged-router',
    '@openelement/tools-release#consumer:packaged-ui',
    '@openelement/tools-release#consumer:packaged-element',
    '@openelement/tools-release#consumer:packaged-unocss',
    '@openelement/www#e2e:browsers',
    '@openelement/element#browser:gate:full',
    '@openelement/fixture-router-native-framework#gate',
    '@openelement/fixture-router-ui-dogfood#gate',
    '@openelement/fixture-router-static-only#gate',
    '@openelement/fixture-router-nitro#typecheck',
    '@openelement/fixture-router-nitro#proof:node',
    '@openelement/fixture-router-nitro#proof:workers',
  ]);
  return steps.filter((step) => !verified.has(step));
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const descriptorName = readFlag(argv, '--descriptor');
  if (descriptorName === undefined) {
    if (argv.length === 0) {
      console.error('gate: at least one task name is required');
      process.exit(2);
    }
    const { ok } = await runGate(argv);
    if (!ok) process.exit(1);
  } else {
    const descriptor = GATE_DESCRIPTORS[descriptorName];
    if (descriptor === undefined) {
      console.error(
        `gate: unknown descriptor '${descriptorName}' (known: ${Object.keys(GATE_DESCRIPTORS).join(', ')})`,
      );
      process.exit(2);
    }
    const phaseName = readFlag(argv, '--phase');
    const phase = phaseName === undefined ? undefined : descriptorPhase(descriptor, phaseName);
    if (phaseName !== undefined && phase === undefined) {
      console.error(
        `gate: descriptor '${descriptor.name}' has no phase '${phaseName}' ` +
          `(known: ${descriptor.phases.map((entry) => entry.name).join(', ')})`,
      );
      process.exit(2);
    }
    const steps = phase === undefined ? descriptorSteps(descriptor) : [...phase.steps];
    if (argv.includes('--print')) {
      for (const step of steps) console.log(step);
      process.exit(0);
    }
    const { ok } = await runGate(
      (descriptorName === 'release' || descriptorName === 'packed') && phase === undefined
        ? remainingReleaseSteps(steps, process.env)
        : steps,
    );
    if (!ok) process.exit(1);
  }
}

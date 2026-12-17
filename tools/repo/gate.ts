/** Run workspace tasks through vp and repository tools through Node. Stop at the first failure. */
import manifest from '../../package.json' with { type: 'json' };
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { spawnCommand } from '../lib/node-command.ts';
import { vpExecutable, vpTaskArgv } from './vp-run-form.ts';

interface GateStepResult {
  name: string;
  ok: boolean;
  durationMs: number;
}

type GateSpawn = (task: string) => Promise<number>;

interface GateStep {
  /** Exact package name the task dispatches against; null = root package. */
  pkg: string | null;
  task: string;
}

const STEP_CHARS = /^[A-Za-z0-9:_-]+$/;
const PKG_CHARS = /^[A-Za-z0-9@/._-]+$/;

export function parseGateStep(step: string): GateStep {
  if (/^tools\/(repo|release)\/[a-z0-9-]+\.ts(?: --(?:check|prepacked|with-ui))?$/.test(step)) {
    return { pkg: null, task: step };
  }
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
    const tool = parsed.task.startsWith('tools/');
    const executable = tool ? process.execPath : vpExecutable(repoRoot);
    const args = tool
      ? parsed.task.split(' ')
      : vpTaskArgv(parsed.pkg ?? manifest.name, parsed.task).slice(1);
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
    'tools/release/consumer-packaged-starter.ts --with-ui',
    'tools/release/consumer-packaged-native.ts',
    '@openelement/tools-release#consumer:packaged-router',
    'tools/release/consumer-packaged-ui.ts',
    'tools/release/consumer-packaged-element.ts',
    'tools/release/consumer-packaged-unocss.ts',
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

type GateDescriptor = Readonly<Record<string, readonly string[]>>;
// Compare the checked-in bytes before any site build can overwrite them.
const TRACKED_CHECKS = [
  '@openelement/ui#ui-manifest:check',
  '@openelement/ui#ui-cem:check',
  'tools/repo/generate-theme-init.ts --check',
] as const;

const RELEASE = {
  'release-line': [
    ...TRACKED_CHECKS,
    'generate:all',
    'tools/repo/check-release-state-machine.ts',
    'tools/release/registry-drift-check.ts',
  ],
  'generated-surfaces': ['tools/repo/check-reference.ts', '@openelement/www#check:content-data'],
  boundaries: [
    '@openelement/www#typecheck',
    'tools/release/check-package-graph.ts',
    'tools/repo/deps-vite-check.ts',
    'tools/repo/check-esm-boundary.ts',
    'tools/repo/generate-openelement-export-files.ts --check',
    '@openelement/tools-repo#url-pattern-list:provenance',
    'tools/repo/check-assets-provenance.ts',
    'tools/repo/check-workspace-links.ts',
    'tools/repo/check-seams.ts',
    'tools/repo/docs-index.ts',
    'tools/repo/check-file-size.ts',
  ],
  site: [
    'typecheck',
    'site:build',
    'tools/repo/check-site-links.ts',
    'tools/repo/check-no-machine-paths.ts',
    'tools/repo/check-doc-figures.ts',
    'tools/repo/check-site-theme-tokens.ts',
    'tools/repo/check-content-examples.ts',
  ],
  'retired-and-abi': [
    'tools/repo/check-doc-claims.ts',
    // Test the published and candidate packages against both runtimes.
    // Matching pairs must render. Cross-version pairs must emit the coded
    // runtime mismatch and no build. Missing registry or pinned Git inputs
    // leave the matrix UNRUN, which fails the gate.
    '@openelement/tools-repo#component-abi:matrix:check',
    'tools/repo/check-coverage.ts',
  ],
  fixtures: [
    '@openelement/fixture-router-static-only#gate',
    '@openelement/fixture-router-native-framework#gate',
    '@openelement/fixture-router-ui-dogfood#gate',
    '@openelement/fixture-web-component-interop#typecheck',
    '@openelement/fixture-web-component-interop#test',
  ],
  browser: [
    '@openelement/element#browser:gate:full',
    '@openelement/e2e-starter-smoke#gate',
    '@openelement/fixture-router-nitro#typecheck',
    '@openelement/fixture-router-nitro#proof:node',
    '@openelement/fixture-router-nitro#proof:workers',
    '@openelement/www#e2e:browsers',
  ],
  payload: ['tools/release/reference-payload.ts'],
} as const satisfies GateDescriptor;

const SOURCE = {
  generated: [...TRACKED_CHECKS, 'generate:all'],
  'types-and-tests': [
    '@openelement/www#typecheck',
    '@openelement/tools-repo#typecheck',
    '@openelement/element#test',
    '@openelement/router#test',
  ],
  'lint-docs': [
    '@openelement/tools-repo#lint:markdown',
    'tools/repo/check-workspace-links.ts',
    'tools/repo/check-seams.ts',
    'tools/repo/docs-index.ts',
    'tools/repo/check-content-dates.ts',
    'tools/repo/check-doc-claims.ts',
  ],
  snapshot: ['tools/repo/check-public-interface-snapshot.ts'],
  'fixtures-browser': [
    '@openelement/fixture-router-request-time#gate',
    '@openelement/element#browser:gate',
  ],
} as const satisfies GateDescriptor;

// verify checks tracked outputs and builds the site before source checks.
// Packed staging runs generate:all before producing tarballs.
const COVERED_BEFORE_SOURCE = new Set<string>([
  ...TRACKED_CHECKS,
  '@openelement/tools-repo#lint:markdown',
  'generate:all',
  '@openelement/element#test',
  '@openelement/router#test',
]);

const VERIFY = {
  workspace: ['check', ...TRACKED_CHECKS, 'test'],
  source: Object.values(SOURCE)
    .flat()
    .filter((step) => !COVERED_BEFORE_SOURCE.has(step)),
  workers: ['@openelement/fixture-router-nitro#proof:workers'],
  packed: ['@openelement/tools-release#gate:packed', 'tools/release/consumer-packaged-site.ts'],
} as const satisfies GateDescriptor;

// Both dry runs stage the same tarballs. The publish dry run also validates them with npm.
const packedGate = (name: 'packed' | 'packed-publish-dry-run'): GateDescriptor => ({
  staging: [
    'generate:all',
    '@openelement/tools-repo#typecheck',
    name === 'packed'
      ? '@openelement/tools-release#pack:dry-run'
      : '@openelement/tools-release#publish:npm:dry-run',
    'tools/release/check-package-artifacts.ts --prepacked',
  ],
  consumers: [
    // The stock ABI harness installs the candidate tarballs and rejects
    // stale ones. Keep it downstream of the packed staging producer.
    '@openelement/tools-repo#component-abi:stock-consumer:check',
    'tools/release/consumer-packaged-starter.ts --with-ui',
    'tools/release/consumer-packaged-native.ts',
    '@openelement/tools-release#consumer:packaged-router',
    'tools/release/consumer-packaged-element.ts',
    'tools/release/consumer-packaged-ui.ts',
    'tools/release/consumer-mixed-versions.ts',
    'tools/release/consumer-packaged-oros.ts',
    'tools/release/consumer-packaged-unocss.ts',
  ],
  'third-party': [
    '@openelement/fixture-third-party-web-components#typecheck',
    '@openelement/fixture-third-party-web-components#smoke',
  ],
});

/** Every descriptor the coordinator can run, keyed by its CLI name. */
export const GATE_DESCRIPTORS: Readonly<Record<string, GateDescriptor>> = {
  release: RELEASE,
  source: SOURCE,
  verify: VERIFY,
  packed: packedGate('packed'),
  'packed-publish-dry-run': packedGate('packed-publish-dry-run'),
};

export function resolveGateArgv(argv: readonly string[]): string[] | undefined {
  if (argv[0] !== '--descriptor')
    return argv.length && argv.every((arg) => !arg.startsWith('--')) ? [...argv] : undefined;
  const [, name, ...options] = argv;
  if (!name || !Object.hasOwn(GATE_DESCRIPTORS, name)) return;
  const gate = GATE_DESCRIPTORS[name]!;
  const flags = options.filter((arg) => arg !== '--print');
  if (flags.length === 0) return Object.values(gate).flat();
  const [flag, phase] = flags;
  if (flags.length !== 2 || flag !== '--phase' || !phase || !Object.hasOwn(gate, phase)) return;
  return [...gate[phase]!];
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const steps = resolveGateArgv(args);
  if (!steps?.length) {
    console.error('gate: expected steps or --descriptor <name> [--phase <phase>] [--print]');
    process.exit(2);
  }
  if (args.includes('--print')) console.log(steps.join('\n'));
  else {
    const release =
      args[0] === '--descriptor' &&
      (args[1] === 'release' || args[1] === 'packed') &&
      !args.includes('--phase');
    const { ok } = await runGate(release ? remainingReleaseSteps(steps, process.env) : steps);
    if (!ok) process.exitCode = 1;
  }
}

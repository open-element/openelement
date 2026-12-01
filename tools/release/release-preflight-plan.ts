/**
 * Release plan: the gate entry points derived from package.json scripts, the plan step/input types, the missing-gate-script check and buildReleasePlan's ordered release train.
 */
export const ALPHA15_VERSION = '1.0.0-alpha.15';
export const ALPHA15_ARCHIVE = '.artifacts/release-evidence/alpha15-ab-jfb-evidence.tar.zst';

/** Gate entry points: package.json script name -> why it runs. */
export const GATE_ENTRY_POINTS: readonly { script: string; purpose: string }[] = [
  { script: 'check', purpose: 'fmt + lint + typecheck + markdown lint' },
  { script: 'test', purpose: 'full vitest qualification (all projects)' },
  { script: 'verify:core', purpose: 'source gate + packed consumer gate' },
  { script: 'release:check', purpose: 'release train + registry truth + packed + publish dry-run' },
  { script: 'site:verify', purpose: 'Site build + every www check' },
];

export type StepKind = 'local-verify' | 'gate' | 'owner-gated' | 'read-back';

export interface PlanStep {
  id: string;
  title: string;
  kind: StepKind;
  /** Exact command, or null for an owner decision step. */
  command: string | null;
  /** True for any step that changes published state. */
  destructive: boolean;
  note: string;
}

export interface PlanInput {
  sha: string;
  version: string;
  tag: string;
  pullRequest: number | null;
  repository: string;
  codeqlRepository: string;
  releaseTag: string;
  archivePath: string;
  evidencePath: string;
}

/** The script names a plan can cite; fails closed if package.json lost one. */
export function missingGateScripts(packageJson: { scripts?: Record<string, string> }): string[] {
  const scripts = packageJson.scripts ?? {};
  return GATE_ENTRY_POINTS.filter((entry) => typeof scripts[entry.script] !== 'string').map(
    (entry) => entry.script,
  );
}

/** Build the ordered plan. Pure: no command is executed here. */
export function buildReleasePlan(input: PlanInput): PlanStep[] {
  const sha7 = input.sha.slice(0, 7);
  const steps: PlanStep[] = [];
  steps.push({
    id: 'toolchain-pins',
    title: 'Fixed toolchain pins agree',
    kind: 'local-verify',
    command: 'node tools/release/check-toolchain-pins.ts',
    destructive: false,
    note: 'node/pnpm/Playwright/Dockerfile vs package.json, .node-version, lockfile and CI workflows',
  });
  if (input.version === ALPHA15_VERSION) {
    steps.push({
      id: 'evidence-archive',
      title: 'Raw measurement package verified',
      kind: 'local-verify',
      command: `node tools/release/verify-evidence-archive.ts --archive ${input.archivePath}`,
      destructive: false,
      note: 'pinned digest, 503 member hashes, 86/22 assertions and JFB recomputation from a local historical archive',
    });
    return steps;
  }
  steps.push({
    id: 'evidence-bind-pr',
    title: 'PR evidence block bound (pre-merge)',
    kind: 'local-verify',
    command:
      `node tools/release/evidence-bind.ts --sha ${input.sha}` +
      (input.pullRequest ? ` --pr ${input.pullRequest}` : '') +
      ` --repo ${input.repository} --codeql-repo ${input.codeqlRepository} --tag ${input.tag}`,
    destructive: false,
    note: 'same contract without the push/main requirement; the checklist snippet for the PR body',
  });
  for (const entry of GATE_ENTRY_POINTS) {
    steps.push({
      id: `gate-${entry.script}`,
      title: `Gate: ${entry.script}`,
      kind: 'gate',
      command: `pnpm run ${entry.script}`,
      destructive: false,
      note: entry.purpose,
    });
  }
  steps.push({
    id: 'qualification-dispatch',
    title: 'Full qualification CI on the exact SHA',
    kind: 'owner-gated',
    command: `gh workflow run autoflow-ci.yml --repo ${input.repository} --ref main -f full_qualification=true -f expected_sha=${input.sha}`,
    destructive: false,
    note: 'wait for the Full qualification result and the Base main push on this SHA',
  });
  steps.push({
    id: 'evidence-bind',
    title: 'Exact-SHA release evidence bound',
    kind: 'local-verify',
    command:
      `node tools/release/evidence-bind.ts --sha ${input.sha}` +
      (input.pullRequest ? ` --pr ${input.pullRequest}` : '') +
      ` --repo ${input.repository} --codeql-repo ${input.codeqlRepository} --tag ${input.tag} --require-main-push --json --out /tmp/release-evidence/${sha7}-release-evidence.json`,
    destructive: false,
    note: 'checks the Full dispatch and main push on the candidate SHA, or one historical Full main push',
  });
  steps.push({
    id: 'publish',
    title: 'Publish dispatch (owner approval through the environment)',
    kind: 'owner-gated',
    command: `gh workflow run autoflow-release.yml --repo ${input.repository} --ref main -f operation=publish -f version=${input.version}`,
    destructive: true,
    note: 'runs after same-SHA Full qualification and main push evidence, plus the release gate and human environment approval',
  });
  steps.push({
    id: 'dist-tag-repoint',
    title: 'Channel dist-tag repair (only if the alias did not move)',
    kind: 'owner-gated',
    command: `gh workflow run autoflow-release.yml --repo ${input.repository} --ref main -f operation=repoint -f tag=alpha -f version=${input.version} -f packages=protocol,element,compiler,router,create,ui`,
    destructive: true,
    note: 'repair path only; the publish job re-points alpha itself, and this operation never publishes a version',
  });
  steps.push({
    id: 'readback-release',
    title: 'Read back the package Release',
    kind: 'read-back',
    command: `gh release view ${input.releaseTag} --repo ${input.repository}`,
    destructive: false,
    note: 'repeat for each shipped package tag; the following check verifies the dist-tags against npm',
  });
  steps.push({
    id: 'readback-registry',
    title: 'Registry truth read-back',
    kind: 'read-back',
    command: 'pnpm --dir tools/repo run release:registry-check',
    destructive: false,
    note: 'read-only npm queries; a drift or false common version fails',
  });
  return steps;
}

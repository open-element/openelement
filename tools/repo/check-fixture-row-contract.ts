/**
 * Fixture-row contract guard (Alpha18 reducibility S0).
 *
 * Every `@openelement/fixture-*` step in the three gate descriptors
 * (`gate-descriptors.ts`) and every fixture command in the CI workflows
 * dispatches a task by exact package name through `vp run`. Those references
 * are hand-written strings across two files, so deleting a fixture task (or a
 * whole fixture package) without deleting its descriptor/CI row leaves a step
 * that can only fail at gate time — or worse, a gate that silently stopped
 * covering its row. This checker makes the reference set fail closed BEFORE a
 * reduction lands:
 *
 *   - every descriptor step of the form `@openelement/fixture-<name>#<task>`
 *     must name a workspace package whose `package.json` declares `<task>`;
 *   - every CI `--filter @openelement/fixture-<name> <task>` command that
 *     appears in a workflow `run:` block must resolve the same way;
 *   - a template filter (`--filter "@openelement/fixture-$fixture" e2e:browsers`,
 *     used by the failure-forensics re-run loop) cannot be resolved statically:
 *     its task must still exist on at least one fixture package, so a deleted
 *     task cannot hide behind the template;
 *   - reading NOTHING fails closed (an empty descriptor or CI row set is a
 *     violation, never a vacuous pass).
 *
 * The workspace list comes from the canonical `pnpm-workspace.yaml` discovery
 * (`workspace-tasks.ts`) and the workflows are the real `.github/workflows`
 * YAML documents, so there is no second hand-maintained list to drift. The
 * check is exposed as a vitest drift guard (`check-fixture-row-contract.test.ts`,
 * tools project) so it runs in the CI `test` job; the CLI is the explicit
 * before/after invocation a reduction commit runs.
 *
 * Manual proof that the guard fails closed: rename one descriptor step task
 * (e.g. `#gate` -> `#not-a-task`) in `gate-descriptors.ts` — the CLI exits 1
 * and names the step; revert to restore. The unit tests pin the same behaviour
 * on synthetic rows.
 *
 * CLI:
 *   node tools/repo/check-fixture-row-contract.ts
 * Exit 0 = every fixture row and CI command resolves; 1 = at least one
 * violation (printed to stderr).
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { emitSummary } from './checker-io.ts';
import { GATE_DESCRIPTORS } from './gate-descriptors.ts';
import { readWorkspaces } from './workspace-tasks.ts';

/** The fixture package namespace every row in this contract dispatches against. */
export const FIXTURE_PACKAGE_PREFIX = '@openelement/fixture-';

/** The CI workflow directory the CI half reads. */
export const CI_WORKFLOW_DIR = '.github/workflows';

/** One `package#task` dispatch reference, from a descriptor or a CI workflow. */
export interface FixtureRowSource {
  /** Human-readable location: the descriptor phase or `workflow:job:step`. */
  label: string;
  /** Exact dispatch package name, or null for a dynamic template filter. */
  pkg: string | null;
  /** The dynamic template filter (`@openelement/fixture-$fixture`) when pkg is null. */
  template?: string;
  /** The task name the dispatch requests. */
  task: string;
}

/** A workspace package (fixture namespace) with the task names it declares. */
export interface FixtureTaskPackage {
  name: string;
  tasks: readonly string[];
}

export interface FixtureRowViolation {
  /** The descriptor phase or CI command the row came from. */
  label: string;
  /** What is wrong and what was expected. */
  detail: string;
}

export interface FixtureRowContractReport {
  descriptorRows: number;
  ciCommands: number;
  dynamicTemplates: number;
  violations: FixtureRowViolation[];
}

/**
 * Every `@openelement/fixture-*` step in the gate descriptors, in descriptor and
 * phase order. Non-fixture steps are outside this contract (their own gates
 * cover them).
 */
export function descriptorFixtureRows(): FixtureRowSource[] {
  const rows: FixtureRowSource[] = [];
  for (const [descriptorName, descriptor] of Object.entries(GATE_DESCRIPTORS)) {
    for (const phase of descriptor.phases) {
      for (const step of phase.steps) {
        const hash = step.indexOf('#');
        if (hash < 0) continue;
        const pkg = step.slice(0, hash);
        if (!pkg.startsWith(FIXTURE_PACKAGE_PREFIX)) continue;
        rows.push({
          label: `descriptor ${descriptorName}/${phase.name}: ${step}`,
          pkg,
          task: step.slice(hash + 1),
        });
      }
    }
  }
  return rows;
}

/**
 * `--filter` invocations in a `run:` block. The accepted forms are the ones the
 * workflows use: the filter value is a plain token or a quoted value, followed
 * by the task token; the task token stops at shell continuation/redirection
 * characters so `... e2e:browsers \` reads `e2e:browsers`.
 */
const FILTER_COMMAND = /--filter[=\s]+(?:"([^"]*)"|'([^']*)'|([^\s"'\\]+))\s+([A-Za-z0-9:_-]+)/g;

function filterValueOf(match: RegExpMatchArray): string {
  return match[1] ?? match[2] ?? match[3] ?? '';
}

/** A workflow step's display name, or a positional fallback. */
function stepName(step: Record<string, unknown>, index: number): string {
  const name = step.name;
  return typeof name === 'string' && name !== '' ? name : `step ${index + 1}`;
}

/**
 * Every fixture dispatch in one workflow document. A malformed document throws
 * (fail closed): silently reading zero commands because the YAML shape moved is
 * exactly the vacuous pass this guard exists to prevent.
 */
export function extractCiFixtureRows(workflow: string, text: string): FixtureRowSource[] {
  let document: unknown;
  try {
    document = parseYaml(text);
  } catch (cause) {
    throw new Error(`${workflow}: not valid YAML`, { cause });
  }
  if (document === null || typeof document !== 'object' || Array.isArray(document)) {
    throw new Error(`${workflow}: must contain a YAML mapping`);
  }
  const jobs = (document as { jobs?: unknown }).jobs;
  if (jobs === undefined) return [];
  if (jobs === null || typeof jobs !== 'object' || Array.isArray(jobs)) {
    throw new Error(`${workflow}: 'jobs' must be a mapping`);
  }
  const rows: FixtureRowSource[] = [];
  for (const [jobId, job] of Object.entries(jobs as Record<string, unknown>)) {
    if (job === null || typeof job !== 'object' || Array.isArray(job)) continue;
    const steps = (job as { steps?: unknown }).steps;
    if (!Array.isArray(steps)) continue;
    for (const [index, step] of steps.entries()) {
      if (step === null || typeof step !== 'object' || Array.isArray(step)) continue;
      const record = step as Record<string, unknown>;
      if (typeof record.run !== 'string') continue;
      const location = `${workflow}:${jobId}:${stepName(record, index)}`;
      for (const match of record.run.matchAll(FILTER_COMMAND)) {
        const filter = filterValueOf(match);
        if (!filter.startsWith(FIXTURE_PACKAGE_PREFIX)) continue;
        const task = match[4]!;
        if (filter.includes('$')) {
          rows.push({
            label: `${location}: --filter ${filter} ${task}`,
            pkg: null,
            template: filter,
            task,
          });
        } else {
          rows.push({ label: `${location}: --filter ${filter} ${task}`, pkg: filter, task });
        }
      }
    }
  }
  return rows;
}

/** The fixture packages the workspace actually declares, with their task names. */
export async function loadFixtureTaskPackages(repoRoot: string): Promise<FixtureTaskPackage[]> {
  const workspaces = await readWorkspaces(repoRoot);
  const packages: FixtureTaskPackage[] = [];
  for (const workspace of workspaces) {
    if (workspace.name === undefined || !workspace.name.startsWith(FIXTURE_PACKAGE_PREFIX)) {
      continue;
    }
    packages.push({ name: workspace.name, tasks: Object.keys(workspace.tasks).sort() });
  }
  return packages;
}

/** Every fixture dispatch in the workflow directory, in file/job/step order. */
export async function collectCiFixtureRows(repoRoot: string): Promise<FixtureRowSource[]> {
  const workflowDir = join(repoRoot, CI_WORKFLOW_DIR);
  let entries;
  try {
    entries = await readdir(workflowDir, { withFileTypes: true });
  } catch (cause) {
    throw new Error(
      `${CI_WORKFLOW_DIR}: missing or unreadable; CI fixture rows cannot be checked`,
      {
        cause,
      },
    );
  }
  const rows: FixtureRowSource[] = [];
  for (const entry of entries
    .filter((candidate) => candidate.isFile() && /\.ya?ml$/.test(candidate.name))
    .sort((left, right) => left.name.localeCompare(right.name))) {
    const text = await readFile(join(workflowDir, entry.name), 'utf8');
    rows.push(...extractCiFixtureRows(entry.name, text));
  }
  return rows;
}

/**
 * Resolve the whole reference set against the workspaces. Pure so the unit tests
 * can pin the fail-closed behaviour without a repository tree.
 */
export function auditFixtureRows(
  packages: readonly FixtureTaskPackage[],
  rows: { descriptor: readonly FixtureRowSource[]; ci: readonly FixtureRowSource[] },
): FixtureRowContractReport {
  const violations: FixtureRowViolation[] = [];
  if (rows.descriptor.length === 0) {
    violations.push({
      label: 'descriptor scan',
      detail: `no ${FIXTURE_PACKAGE_PREFIX}* step was found; the guard must read at least one`,
    });
  }
  if (rows.ci.length === 0) {
    violations.push({
      label: 'CI scan',
      detail: `no fixture command was found in ${CI_WORKFLOW_DIR}; the guard must read at least one`,
    });
  }

  const tasksByPackage = new Map(packages.map((pkg) => [pkg.name, new Set(pkg.tasks)]));
  const anyFixtureTask = new Set(packages.flatMap((pkg) => pkg.tasks));
  let dynamicTemplates = 0;

  const check = (row: FixtureRowSource): void => {
    if (row.pkg === null) {
      dynamicTemplates += 1;
      if (!anyFixtureTask.has(row.task)) {
        violations.push({
          label: row.label,
          detail: `dynamic filter '${row.template}' runs task '${row.task}', which no fixture package declares`,
        });
      }
      return;
    }
    const tasks = tasksByPackage.get(row.pkg);
    if (tasks === undefined) {
      violations.push({
        label: row.label,
        detail: `package '${row.pkg}' is not a workspace member, so the step cannot dispatch`,
      });
      return;
    }
    if (!tasks.has(row.task)) {
      violations.push({
        label: row.label,
        detail: `package '${row.pkg}' declares no task '${row.task}' (declared: ${
          [...tasks].join(', ') || '(none)'
        })`,
      });
    }
  };

  for (const row of rows.descriptor) check(row);
  for (const row of rows.ci) check(row);

  return {
    descriptorRows: rows.descriptor.length,
    ciCommands: rows.ci.length,
    dynamicTemplates,
    violations,
  };
}

/** Read the live descriptor/CI/workspace surfaces and audit them. */
export async function checkFixtureRowContract(repoRoot: string): Promise<FixtureRowContractReport> {
  const [packages, ciRows] = await Promise.all([
    loadFixtureTaskPackages(repoRoot),
    collectCiFixtureRows(repoRoot),
  ]);
  return auditFixtureRows(packages, { descriptor: descriptorFixtureRows(), ci: ciRows });
}

async function main(): Promise<void> {
  const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
  const report = await checkFixtureRowContract(repoRoot).then(undefined, (error: unknown) => {
    console.error(`fixture-row: could not read the contract surface: ${(error as Error).message}`);
    return undefined;
  });
  if (report === undefined) {
    process.exitCode = 1;
    return;
  }
  for (const violation of report.violations) {
    console.error(`fixture-row: ${violation.label}: ${violation.detail}`);
  }
  if (report.violations.length > 0) {
    console.error(`fixture-row: ${report.violations.length} violation(s)`);
    process.exitCode = 1;
    return;
  }
  emitSummary(
    `fixture-row contract: ${report.descriptorRows} descriptor row(s), ` +
      `${report.ciCommands} CI command(s) (${report.dynamicTemplates} dynamic template(s)), ` +
      '0 violation(s)',
  );
}

if (import.meta.main) await main();

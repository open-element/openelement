/** Release authorization and the workflow tests share the required CI jobs. */
/**
 * Which CI tier a qualification job belongs to. The lane is also what makes a
 * Base run's job listing a different shape from a Full run's: a heavy job that
 * is skipped by its job-level `if:` is listed ONCE by its bare job ID and its
 * matrix never expands.
 */
type CiQualificationLane = 'base' | 'heavy';

interface CiQualificationJob {
  /** The job ID in autoflow-ci.yml. */
  readonly id: string;
  /** Base jobs run on every push/PR; heavy jobs run only in a full dispatch. */
  readonly lane: CiQualificationLane;
  /** Every GitHub job-instance name that job expands to, in matrix order. */
  readonly instances: readonly string[];
}

/**
 * The run-binding guard. It is not one of the nine qualification job IDs, but
 * its conclusion is still part of the evidence contract (every qualification
 * job needs it, and CI's header counts it among the thirteen instances).
 */
export const CI_GUARD_JOB = 'sha-guard';

/** The nine qualification job IDs and their twelve matrix instances. */
export const CI_QUALIFICATION_JOBS: readonly CiQualificationJob[] = [
  { id: 'lint', lane: 'base', instances: ['lint'] },
  { id: 'test', lane: 'base', instances: ['test'] },
  { id: 'e2e', lane: 'base', instances: ['e2e'] },
  { id: 'pack', lane: 'base', instances: ['pack'] },
  {
    id: 'e2e-full',
    lane: 'heavy',
    instances: ['e2e-full (site-e2e)', 'e2e-full (fixture-gates)'],
  },
  { id: 'bfcache', lane: 'heavy', instances: ['bfcache'] },
  {
    id: 'node-serve-smoke',
    lane: 'heavy',
    instances: ['node-serve-smoke (24)', 'node-serve-smoke (26)'],
  },
  {
    id: 'packed-consumer-matrix',
    lane: 'heavy',
    instances: ['packed-consumer-matrix (ubuntu-24.04)', 'packed-consumer-matrix (macos-latest)'],
  },
  { id: 'fresh-install', lane: 'heavy', instances: ['fresh-install'] },
];

// GitHub lists a skipped matrix job once under its job ID. Only the jobs
// which ran have an entry per instance.
export const CI_BASE_LISTING = [
  { name: CI_GUARD_JOB, conclusion: 'success' as const },
  ...CI_QUALIFICATION_JOBS.filter((job) => job.lane === 'base').flatMap((job) =>
    job.instances.map((name) => ({ name, conclusion: 'success' as const })),
  ),
  ...CI_QUALIFICATION_JOBS.filter((job) => job.lane === 'heavy').map((job) => ({
    name: job.id,
    conclusion: 'skipped' as const,
  })),
];
export const CI_RUN_INSTANCES = [
  CI_GUARD_JOB,
  ...CI_QUALIFICATION_JOBS.flatMap((job) => job.instances),
];
export const CI_TOTAL_RUN_INSTANCES = CI_RUN_INSTANCES.length;
/** The subset of a parsed workflow job this derivation reads. */
interface WorkflowJobShape {
  name?: unknown;
  strategy?: unknown;
  uses?: unknown;
}

/** Values GitHub substitutes into the default matrix job name. */
type MatrixValue = string | number | boolean;

function matrixValues(value: unknown, jobId: string, problems: string[]): MatrixValue[] | null {
  if (!Array.isArray(value) || value.length === 0) {
    problems.push(`${jobId}: matrix value is not a non-empty literal array`);
    return null;
  }
  for (const entry of value) {
    if (typeof entry !== 'string' && typeof entry !== 'number' && typeof entry !== 'boolean') {
      problems.push(`${jobId}: matrix value ${JSON.stringify(entry)} is not a literal`);
      return null;
    }
  }
  return value as MatrixValue[];
}

/**
 * Derive the default GitHub job-instance names from a parsed workflow `jobs`
 * block. Only the forms `autoflow-ci.yml` uses are accepted (no custom `name:`,
 * no matrix `include`/`exclude`, literal arrays); anything else is a finding so
 * the checked projection fails closed instead of silently missing a leg.
 */
export function deriveRunInstanceNames(jobs: Record<string, WorkflowJobShape>): {
  instances: string[];
  problems: string[];
} {
  const instances: string[] = [];
  const problems: string[] = [];
  for (const [jobId, job] of Object.entries(jobs)) {
    if (job.name !== undefined) {
      problems.push(`${jobId}: custom job name '${String(job.name)}' cannot be derived`);
      continue;
    }
    const strategy = job.strategy as { matrix?: unknown } | undefined;
    if (strategy?.matrix === undefined) {
      instances.push(jobId);
      continue;
    }
    if (typeof strategy.matrix !== 'object' || strategy.matrix === null) {
      problems.push(`${jobId}: strategy.matrix is not a mapping`);
      continue;
    }
    const dimensions = Object.entries(strategy.matrix as Record<string, unknown>);
    if (dimensions.length !== 1) {
      problems.push(
        `${jobId}: matrix has ${dimensions.length} dimensions; this derivation supports exactly one`,
      );
      continue;
    }
    const [dimension, rawValues] = dimensions[0]!;
    if (dimension === 'include' || dimension === 'exclude') {
      problems.push(`${jobId}: matrix '${dimension}' entries are not supported`);
      continue;
    }
    const values = matrixValues(rawValues, jobId, problems);
    if (values === null) continue;
    for (const value of values) instances.push(`${jobId} (${String(value)})`);
  }
  return { instances, problems };
}

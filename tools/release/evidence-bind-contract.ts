/** GitHub data used by the publish CI guard and the per-package Release writer. */
/** The workflow whose runs are the qualification evidence. */
export const EVIDENCE_WORKFLOW = 'autoflow-ci.yml';

export interface CiRun {
  id: number;
  attempt: number;
  status: string;
  conclusion: string | null;
  event: string;
  headBranch: string | null;
  headSha: string;
  createdAt: string;
}

export interface CiJob {
  name: string;
  status: string;
  conclusion: string | null;
}

/** The subset of raw GitHub CI run JSON this tool reads. */
export interface RawRun {
  id: number;
  run_attempt?: number;
  attempt?: number;
  status: string;
  conclusion: string | null;
  event: string;
  head_branch: string | null;
  head_sha: string;
  created_at: string;
}

export interface EvidenceSource {
  listWorkflowRuns(workflow: string, sha: string): Promise<CiRun[]>;
  getRun(runId: number): Promise<CiRun | null>;
  listJobs(runId: number): Promise<{ totalCount: number; jobs: CiJob[] } | null>;
  getTagSha(tag: string): Promise<string | null>;
  getRelease(tag: string): Promise<{ createdAt: string; htmlUrl: string } | null>;
}

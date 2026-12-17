/** Read-only GitHub source for live release qualification and package tags. */
import { runWithOutput } from '../lib/node-command.ts';
import { isTransportFailure } from './network-failure.ts';
/** GitHub data used by the publish CI guard and the framework Release writer. */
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
interface RawRun {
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

/** True when a failure reads as "the network is not available" (loud SKIP). */
export function isOfflineFailure(message: string): boolean {
  return (
    isTransportFailure(message) ||
    message.includes('error connecting to api.github.com') ||
    message.includes('Could not resolve host') ||
    message.includes('network is unreachable')
  );
}

function toRun(raw: RawRun): CiRun {
  return {
    id: raw.id,
    attempt: raw.run_attempt ?? raw.attempt ?? 1,
    status: raw.status,
    conclusion: raw.conclusion,
    event: raw.event,
    headBranch: raw.head_branch,
    headSha: raw.head_sha,
    createdAt: raw.created_at,
  };
}

function githubRequest(path: string) {
  return runWithOutput('gh', ['api', '-H', 'Accept: application/vnd.github+json', path], {
    stdin: 'null',
  });
}

async function ghApi<T>(path: string): Promise<T> {
  const result = await githubRequest(path);
  if (result.code !== 0)
    throw new Error(`gh api ${path} failed: ${result.stderr.trim() || result.stdout.trim()}`);
  return JSON.parse(result.stdout) as T;
}

/** \`gh api\` against a resource that may legitimately be absent (404 -> null). */
async function ghApiOptional<T>(path: string): Promise<T | null> {
  const result = await githubRequest(path);
  if (result.code === 0) return JSON.parse(result.stdout) as T;
  const message = `${result.stderr}${result.stdout}`;
  if (/HTTP 404|Not Found/i.test(message)) return null;
  throw new Error(`gh api ${path} failed: ${message.trim()}`);
}

export function createGhSource(repository: string): EvidenceSource {
  return {
    async listWorkflowRuns(workflow, sha) {
      const answer = await ghApi<{ workflow_runs: RawRun[] }>(
        `repos/${repository}/actions/workflows/${workflow}/runs?head_sha=${sha}&per_page=100`,
      );
      return answer.workflow_runs.map(toRun);
    },
    async getRun(runId) {
      const raw = await ghApiOptional<RawRun>(`repos/${repository}/actions/runs/${runId}`);
      return raw ? toRun(raw) : null;
    },
    async listJobs(runId) {
      const answer = await ghApiOptional<{ total_count: number; jobs: CiJob[] }>(
        `repos/${repository}/actions/runs/${runId}/jobs?per_page=100&filter=latest`,
      );
      return answer
        ? {
            totalCount: answer.total_count,
            jobs: answer.jobs.map((job) => ({
              name: job.name,
              status: job.status,
              conclusion: job.conclusion,
            })),
          }
        : null;
    },
    async getTagSha(tag) {
      type RefObject = { object?: { sha?: string; type?: string } };
      const answer = await ghApiOptional<RefObject>(
        `repos/${repository}/git/ref/tags/${encodeURIComponent(tag)}`,
      );
      if (!answer) return null;

      const seen = new Set<string>();
      let object = answer.object;
      while (object?.sha && /^[a-f0-9]{40}$/u.test(object.sha) && !seen.has(object.sha)) {
        if (object.type === 'commit') return object.sha;
        if (object.type !== 'tag') break;
        seen.add(object.sha);
        const annotated = await ghApiOptional<RefObject>(
          `repos/${repository}/git/tags/${object.sha}`,
        );
        object = annotated?.object;
      }
      throw new Error(`GitHub tag ${tag} did not resolve to a commit`);
    },
    async getRelease(tag) {
      const answer = await ghApiOptional<{ created_at: string; html_url: string }>(
        `repos/${repository}/releases/tags/${encodeURIComponent(tag)}`,
      );
      return answer ? { createdAt: answer.created_at, htmlUrl: answer.html_url } : null;
    },
  };
}

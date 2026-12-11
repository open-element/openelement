/** Read-only GitHub source for live release qualification and package tags. */
import { spawn } from 'node:child_process';
import type { CiJob, CiRun, EvidenceSource, RawRun } from './evidence-bind-contract.ts';

/** True when a failure reads as "the network is not available" (loud SKIP). */
export function isOfflineFailure(message: string): boolean {
  const markers = [
    'ENOTFOUND',
    'EAI_AGAIN',
    'ETIMEDOUT',
    'ECONNREFUSED',
    'ECONNRESET',
    'ENETUNREACH',
    'EHOSTUNREACH',
    'getaddrinfo',
    'socket hang up',
    'error connecting to api.github.com',
    'Could not resolve host',
    'network is unreachable',
  ];
  return markers.some((marker) => message.includes(marker));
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

async function run(
  cmd: string,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  return await new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

async function ghApi<T>(path: string): Promise<T> {
  const result = await run('gh', ['api', '-H', 'Accept: application/vnd.github+json', path]);
  if (result.code !== 0)
    throw new Error(`gh api ${path} failed: ${result.stderr.trim() || result.stdout.trim()}`);
  return JSON.parse(result.stdout) as T;
}

/** \`gh api\` against a resource that may legitimately be absent (404 -> null). */
async function ghApiOptional<T>(path: string): Promise<T | null> {
  const result = await run('gh', ['api', '-H', 'Accept: application/vnd.github+json', path]);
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

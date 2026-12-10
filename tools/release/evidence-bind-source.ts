/**
 * Evidence sources: the raw API answer types and their normalizers, the offline-skip classifier, and the two source implementations (the live `gh` CLI source and the offline fixture source) behind one EvidenceSource interface.
 */
import { spawn } from 'node:child_process';
import type {
  CiArtifact,
  CiJob,
  CiRun,
  CodeqlAlert,
  EvidenceFixtures,
  EvidenceSource,
  RawAlert,
  RawArtifact,
  RawJob,
  RawRun,
} from './evidence-bind-contract.ts';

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
    updatedAt: raw.updated_at,
    htmlUrl: raw.html_url,
  };
}

function toJob(raw: RawJob): CiJob {
  // Matrix instances render as "id (instance label)"; the base ID is the key.
  const match = /^([^()]+?)(?:\s+\((.+)\))?$/.exec(raw.name);
  return {
    id: raw.id,
    name: raw.name,
    status: raw.status,
    conclusion: raw.conclusion,
    startedAt: raw.started_at,
    completedAt: raw.completed_at,
    htmlUrl: raw.html_url,
    instance: match?.[2] ?? null,
  };
}

function toArtifact(raw: RawArtifact): CiArtifact {
  return {
    id: raw.id,
    name: raw.name,
    sizeInBytes: raw.size_in_bytes,
    expired: raw.expired,
    createdAt: raw.created_at,
  };
}

/** The severity a checklist cites: GitHub's security level when present. */
export function alertSeverity(alert: CodeqlAlert): string {
  return alert.securitySeverity ?? alert.severity;
}

function toAlert(raw: RawAlert): CodeqlAlert {
  return {
    number: raw.number,
    ruleId: raw.rule.id,
    severity: raw.rule.severity,
    securitySeverity: raw.rule.security_severity_level ?? null,
    state: raw.state,
    dismissedReason: raw.dismissed_reason ?? null,
    tool: raw.tool.name,
    ref: raw.most_recent_instance?.ref ?? '',
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
    htmlUrl: raw.html_url,
  };
}

/** Base job ID of an API job name: \`e2e-full (site-e2e)\` -> \`e2e-full\`. */
export function jobBaseId(name: string): string {
  const match = /^([^()]+?)(?:\s+\((.+)\))?$/.exec(name);
  return (match?.[1] ?? name).trim();
}

export async function run(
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

/** Live source: \`gh\` CLI for GitHub, \`npm view\` for dist-tags (read-only). */
export function createGhSource(repository: string): EvidenceSource {
  return {
    origin: `gh api (repository ${repository}) + npm view`,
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
      const answer = await ghApiOptional<{ total_count: number; jobs: RawJob[] }>(
        `repos/${repository}/actions/runs/${runId}/jobs?per_page=100&filter=latest`,
      );
      return answer ? { totalCount: answer.total_count, jobs: answer.jobs.map(toJob) } : null;
    },
    async listArtifacts(runId) {
      const answer = await ghApiOptional<{ total_count: number; artifacts: RawArtifact[] }>(
        `repos/${repository}/actions/runs/${runId}/artifacts?per_page=100`,
      );
      return answer
        ? { totalCount: answer.total_count, artifacts: answer.artifacts.map(toArtifact) }
        : null;
    },
    async listCodeqlAlerts(ref) {
      // The authoritative list: every page, per alert, never a check-run summary.
      const alerts: CodeqlAlert[] = [];
      for (let page = 1; page <= 20; page += 1) {
        const answer = await ghApi<RawAlert[]>(
          `repos/${repository}/code-scanning/alerts?ref=${encodeURIComponent(ref)}&state=open,dismissed,fixed&per_page=100&page=${page}`,
        );
        alerts.push(...answer.map(toAlert));
        if (answer.length < 100) break;
      }
      return { ref, alerts };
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
    async npmDistTags(packageName) {
      const result = await run('npm', ['view', packageName, 'dist-tags', '--json']);
      if (result.code !== 0) {
        return {
          name: packageName,
          distTags: {},
          error: result.stderr.trim() || result.stdout.trim(),
        };
      }
      const parsed = JSON.parse(result.stdout) as Record<string, string>;
      return { name: packageName, distTags: parsed };
    },
  };
}

/** Offline source: recorded API answers; a missing key is a loud skip. */
export function createFixtureSource(fixtures: EvidenceFixtures, origin: string): EvidenceSource {
  // Every method returns a Promise by contract; the fixture answers are already
  // in memory, so the values are wrapped instead of marking the methods async
  // with nothing to await (the error path is a rejection for the same reason).
  const missing = (key: string): Promise<never> =>
    Promise.reject(new Error(`fixture-missing: ${key}`));
  return {
    origin,
    listWorkflowRuns() {
      if (!fixtures.runs) return missing('runs');
      return Promise.resolve(fixtures.runs.map(toRun));
    },
    getRun(runId) {
      const raw = fixtures.runDetails?.[String(runId)];
      if (!raw) return missing(`runDetails/${runId}`);
      return Promise.resolve(toRun(raw));
    },
    listJobs(runId) {
      const listing = fixtures.jobs?.[String(runId)];
      if (!listing) return missing(`jobs/${runId}`);
      return Promise.resolve({ totalCount: listing.total_count, jobs: listing.jobs.map(toJob) });
    },
    listArtifacts(runId) {
      const listing = fixtures.artifacts?.[String(runId)];
      if (!listing) return missing(`artifacts/${runId}`);
      return Promise.resolve({
        totalCount: listing.total_count,
        artifacts: listing.artifacts.map(toArtifact),
      });
    },
    listCodeqlAlerts() {
      if (!fixtures.codeql) return missing('codeql');
      if ('error' in fixtures.codeql) return Promise.resolve({ error: fixtures.codeql.error });
      return Promise.resolve({
        ref: fixtures.codeql.ref,
        alerts: fixtures.codeql.alerts.map(toAlert),
      });
    },
    getTagSha(tag) {
      if (!fixtures.tags) return missing('tags');
      return Promise.resolve(fixtures.tags[tag] ?? null);
    },
    getRelease(tag) {
      if (!fixtures.releases) return missing('releases');
      const raw = fixtures.releases[tag];
      return Promise.resolve(raw ? { createdAt: raw.created_at, htmlUrl: raw.html_url } : null);
    },
    npmDistTags(packageName) {
      const entry = fixtures.distTags?.[packageName];
      if (!entry) return missing(`distTags/${packageName}`);
      if ('error' in entry) {
        return Promise.resolve({ name: packageName, distTags: {}, error: entry.error });
      }
      return Promise.resolve({ name: packageName, distTags: entry.distTags });
    },
  };
}

export function skipReason(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (message.startsWith('fixture-missing:')) return message;
  if (isOfflineFailure(message)) return `offline: ${message}`;
  return `unavailable: ${message}`;
}

export function isSkip(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith('fixture-missing:') || isOfflineFailure(message);
}

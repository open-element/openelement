/**
 * The evidence document contract: CI run/job/artifact, CodeQL alert and dist-tag types, the evidence document/verdict shape, its parser, and the shipped-package constants. Types only plus the one parser, so readers and writers share one definition.
 */
import { PUBLISHED_PACKAGE_NAMES } from '../lib/release-roster.ts';

/** The workflow whose runs are the qualification evidence. */
export const EVIDENCE_WORKFLOW = 'autoflow-ci.yml';

/**
 * The published packages whose dist-tags are part of the evidence — DERIVED
 * from the ONE retained roster (release-state.json's `status: published`
 * entries), never a second hand-written list (audit S4-07).
 */
export const RELEASE_PACKAGES: readonly string[] = PUBLISHED_PACKAGE_NAMES;

export interface CiRun {
  id: number;
  attempt: number;
  status: string;
  conclusion: string | null;
  event: string;
  headBranch: string | null;
  headSha: string;
  createdAt: string;
  updatedAt: string;
  htmlUrl: string;
}

export interface CiJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  startedAt: string | null;
  completedAt: string | null;
  htmlUrl: string;
  /** The matrix instance label GitHub renders after the job ID, if any. */
  instance: string | null;
}

export interface CiArtifact {
  id: number;
  name: string;
  sizeInBytes: number;
  expired: boolean;
  createdAt: string;
}

interface CiJobEvidence {
  runId: number;
  jobs: CiJob[];
  jobListingTotal: number;
}

export interface CodeqlAlert {
  number: number;
  ruleId: string;
  /** The rule's own severity (CodeQL's `error`/`warning`). */
  severity: string;
  /** The GitHub security severity when the rule carries one (`medium` etc.). */
  securitySeverity: string | null;
  state: string;
  dismissedReason: string | null;
  tool: string;
  ref: string;
  createdAt: string;
  updatedAt: string;
  htmlUrl: string;
}

export interface PackageDistTags {
  name: string;
  /** Dist-tag -> version, exactly as the registry served it. */
  distTags: Record<string, string>;
  /** Set when the registry did not answer (non-network failures are refusals). */
  error?: string;
}

export interface EvidenceDocument {
  schemaVersion: 1;
  collectedAt: string;
  candidate: {
    sha: string;
    repository: string;
    pullRequest: number | null;
    tag: string;
    packages: readonly string[];
    workflow: string;
    /** True when a push/main run is additionally required (release contract). */
    requireMainPush: boolean;
  };
  ci: {
    origin: string;
    runs: CiRun[];
    qualificationRunId: number | null;
    /**
     * An independent successful main push when the Full qualification was a
     * dispatch. A historical Full main push already proves both requirements.
     */
    mainPush?: CiJobEvidence | null;
    /** Exact successful Base listings skipped ahead of the Full release run. */
    skippedBaseRuns?: CiJobEvidence[];
    /** How the full qualification run was selected from its exact job listing. */
    selectionBasis: string | null;
    /** Successful runs whose job instances did not satisfy the contract. */
    rejectedRuns: { id: number; reason: string }[];
    jobs: CiJob[];
    jobListingTotal: number | null;
    artifacts: CiArtifact[];
    artifactListingTotal: number | null;
  };
  codeql: {
    origin: string;
    ref: string;
    queriedAt: string | null;
    alerts: CodeqlAlert[];
    error: string | null;
  };
  registry: {
    origin: string;
    queriedAt: string | null;
    packages: PackageDistTags[];
    error: string | null;
  };
  git: {
    origin: string;
    tag: { name: string; sha: string | null; exists: boolean; error?: string };
    release: {
      tag: string;
      exists: boolean;
      createdAt: string | null;
      htmlUrl: string | null;
      error?: string;
    };
  };
}

export interface EvidenceVerdict {
  /** True only when every dimension was queried and every rule passed. */
  qualified: boolean;
  /** Fail-closed findings: the candidate must not be cited as qualified. */
  refusals: string[];
  /** Dimensions that could not be queried (loud SKIP; never a silent pass). */
  skips: string[];
  /** Non-blocking facts the checklist must still carry (e.g. open alerts). */
  notes: string[];
}

/** Read a bare evidence document or the envelope written by --json. */
export function parseEvidenceDocument(raw: string): EvidenceDocument {
  const parsed = JSON.parse(raw) as
    | (Partial<EvidenceDocument> & { document?: EvidenceDocument })
    | null;
  const document = parsed?.document ?? parsed;
  if (document?.schemaVersion !== 1 || !document.candidate || !document.ci) {
    throw new Error('expected a version 1 evidence document');
  }
  return document as EvidenceDocument;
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
  updated_at: string;
  html_url: string;
}

export interface RawJob {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
  html_url: string;
}

export interface RawArtifact {
  id: number;
  name: string;
  size_in_bytes: number;
  expired: boolean;
  created_at: string;
}

export interface RawAlert {
  number: number;
  state: string;
  created_at: string;
  updated_at: string;
  html_url: string;
  dismissed_reason?: string | null;
  rule: { id: string; severity: string; security_severity_level?: string | null };
  tool: { name: string };
  most_recent_instance?: { ref?: string };
}

/** Recorded API answers for offline evaluation. Missing keys are skips. */
export interface EvidenceFixtures {
  runs?: RawRun[];
  runDetails?: Record<string, RawRun>;
  jobs?: Record<string, { total_count: number; jobs: RawJob[] }>;
  artifacts?: Record<string, { total_count: number; artifacts: RawArtifact[] }>;
  codeql?: { ref: string; alerts: RawAlert[] } | { ref: string; error: string };
  tags?: Record<string, string | null>;
  releases?: Record<string, { name: string; created_at: string; html_url: string } | null>;
  distTags?: Record<string, { distTags: Record<string, string> } | { error: string }>;
}

export interface EvidenceSource {
  /** Human-readable origin recorded in the document. */
  readonly origin: string;
  listWorkflowRuns(workflow: string, sha: string): Promise<CiRun[]>;
  getRun(runId: number): Promise<CiRun | null>;
  listJobs(runId: number): Promise<{ totalCount: number; jobs: CiJob[] } | null>;
  listArtifacts(runId: number): Promise<{ totalCount: number; artifacts: CiArtifact[] } | null>;
  listCodeqlAlerts(
    ref: string,
  ): Promise<{ ref: string; alerts: CodeqlAlert[] } | { error: string }>;
  getTagSha(tag: string): Promise<string | null>;
  getRelease(tag: string): Promise<{ createdAt: string; htmlUrl: string } | null>;
  npmDistTags(packageName: string): Promise<PackageDistTags>;
}

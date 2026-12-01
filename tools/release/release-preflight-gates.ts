/**
 * Owner gates, local checks and the evidence assessment: authorization/step assessment, the local-check runner, the evidence-bind verdict assessment and the rendered preflight report.
 */
import { spawn } from 'node:child_process';
import process from 'node:process';
import { evaluateDocument } from './evidence-bind-collect.ts';
import type { EvidenceDocument } from './evidence-bind-contract.ts';
import type { PlanInput, PlanStep, StepKind } from './release-preflight-plan.ts';
import { ALPHA15_VERSION } from './release-preflight-plan.ts';

export interface Authorization {
  /** `--authorize-destructive` was passed. */
  authorized: boolean;
  /** `--confirm-sha` value: the operator names the SHA they mean. */
  confirmedSha: string | null;
  /** `OPEN_ELEMENT_RELEASE_APPROVED=1` marker. */
  approved: boolean;
}

export interface StepAssessment {
  refused: string[];
  authorizedForOwner: string[];
}

/**
 * Assess the owner-gated steps against an explicit authorization. In dry-run
 * (no execute flag) nothing is refused: refusal is about *proceeding*, and a
 * dry run only plans. In execute mode every destructive step must be
 * authorized, bound to the same SHA, and approved by the environment marker.
 */
export function assessOwnerGates(
  steps: readonly PlanStep[],
  sha: string,
  authorization: Authorization,
  execute: boolean,
): StepAssessment {
  const refused: string[] = [];
  const authorizedForOwner: string[] = [];
  if (!execute) return { refused, authorizedForOwner };
  for (const step of steps) {
    if (!step.destructive) continue;
    if (!authorization.authorized) {
      refused.push(`${step.id}: destructive step refused; pass --authorize-destructive`);
      continue;
    }
    if (authorization.confirmedSha !== sha) {
      refused.push(
        `${step.id}: --confirm-sha '${authorization.confirmedSha ?? '(missing)'}' is not the evidence SHA ${sha}`,
      );
      continue;
    }
    if (!authorization.approved) {
      refused.push(
        `${step.id}: OPEN_ELEMENT_RELEASE_APPROVED=1 is not set; owner approval is not recorded`,
      );
      continue;
    }
    authorizedForOwner.push(step.id);
  }
  return { refused, authorizedForOwner };
}

export interface LocalCheck {
  id: string;
  command: string;
  code: number;
  output: string;
}

type Runner = (
  command: string,
  args: string[],
) => Promise<{ code: number; stdout: string; stderr: string }>;

export const defaultRunner: Runner = async (command, args) =>
  await new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('close', (code) => resolvePromise({ code: code ?? -1, stdout, stderr }));
  });

/** Run the read-only local verifiers (never a gate or an owner action). */
export async function runLocalChecks(
  input: PlanInput,
  runner: Runner = defaultRunner,
): Promise<LocalCheck[]> {
  const checks: LocalCheck[] = [];
  const runNode = async (id: string, args: string[]): Promise<void> => {
    const result = await runner(process.execPath, args);
    checks.push({
      id,
      command: `node ${args.join(' ')}`,
      code: result.code,
      output: `${result.stdout}${result.stderr}`.trim(),
    });
  };
  await runNode('toolchain-pins', ['tools/release/check-toolchain-pins.ts', '--json']);
  if (input.version === ALPHA15_VERSION) {
    await runNode('evidence-archive', [
      'tools/release/verify-evidence-archive.ts',
      '--archive',
      input.archivePath,
      '--json',
    ]);
  }
  return checks;
}

/** Assess a recorded evidence document (REL-01) as the release gate. */
export function assessEvidence(
  document: EvidenceDocument,
  sha: string,
): {
  qualified: boolean;
  refusals: string[];
  skips: string[];
} {
  const verdict = evaluateDocument(document, sha, true);
  return { qualified: verdict.qualified, refusals: verdict.refusals, skips: verdict.skips };
}

export interface PreflightReport {
  sha: string;
  version: string;
  tag: string;
  mode: 'dry-run' | 'execute';
  steps: PlanStep[];
  localChecks: LocalCheck[];
  evidence: { qualified: boolean; refusals: string[]; skips: string[] } | null;
  ownerGateRefusals: string[];
  authorizedForOwner: string[];
}

export function renderPreflight(report: PreflightReport): string {
  const lines: string[] = [];
  lines.push(`OpenElement release preflight — ${report.mode}`);
  lines.push(`  candidate: ${report.sha}`);
  lines.push(`  version:   ${report.version}  (umbrella tag ${report.tag})`);
  lines.push('');
  if (report.localChecks.length > 0) {
    lines.push('Read-only local verification (run now):');
    for (const check of report.localChecks) {
      lines.push(`  ${check.code === 0 ? 'PASS' : 'FAIL'}  ${check.command}`);
      if (check.code !== 0) {
        for (const line of check.output.split('\n').slice(-6)) lines.push(`        ${line}`);
      }
    }
    lines.push('');
  }
  if (report.evidence) {
    lines.push(
      report.evidence.qualified
        ? 'Recorded evidence document: QUALIFIED.'
        : 'Recorded evidence document: NOT QUALIFIED — do not proceed.',
    );
    for (const refusal of report.evidence.refusals) lines.push(`  REFUSAL: ${refusal}`);
    for (const skip of report.evidence.skips) lines.push(`  SKIP: ${skip}`);
    lines.push('');
  }
  const headings: Record<StepKind, string> = {
    'local-verify': 'Read-only verification commands',
    gate: 'Gates (run by the Lead, serialized)',
    'owner-gated': 'Owner-gated actions (never executed by this tool)',
    'read-back': 'Read-backs after publication',
  };
  let kind: StepKind | undefined;
  for (const step of report.steps) {
    if (kind !== step.kind) {
      if (kind) lines.push('');
      kind = step.kind;
      lines.push(`${headings[kind]}:`);
    }
    const label = step.destructive
      ? report.mode === 'execute' && report.authorizedForOwner.includes(step.id)
        ? 'AUTHORIZED (owner applies)'
        : 'OWNER GATE'
      : step.kind === 'gate'
        ? 'GATE'
        : 'OK';
    lines.push(`  [${label}] ${step.title}`);
    if (step.command) lines.push(`      $ ${step.command}`);
    lines.push(`      ${step.note}`);
  }
  if (kind) lines.push('');
  if (report.ownerGateRefusals.length > 0) {
    lines.push('REFUSED destructive actions:');
    for (const refusal of report.ownerGateRefusals) lines.push(`  REFUSAL: ${refusal}`);
    lines.push('');
  }
  const localFailed = report.localChecks.some((check) => check.code !== 0);
  const evidenceFailed = report.evidence !== null && !report.evidence.qualified;
  const refused = report.ownerGateRefusals.length > 0;
  lines.push(
    localFailed || evidenceFailed || refused
      ? 'VERDICT: preflight FAILED — fix the findings above before any owner-gated step.'
      : report.mode === 'dry-run'
        ? 'VERDICT: plan ready. This was a dry run: no destructive action ran and none will unless the owner authorizes it.'
        : 'VERDICT: authorized steps are listed for the owner; this tool never publishes.',
  );
  return `${lines.join('\n')}\n`;
}

/**
 * release-publish-intent-scenarios-trigger.ts — the trigger surface and dispatch-guard scenarios of the explicit-release-intent
 * harness: no push/merge/CI-success/Full-qualification path reaches a publish,
 * and the dispatch guard refuses an empty or unknown operation.
 *
 * Registered into the runMatrix scenario sequence by
 * tools/repo/check-release-publish-intent.ts; the scenario bodies are the
 * original matrix rows, moved verbatim behind a shared harness context.
 */

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_RELEASE_WORKFLOW,
  WORKFLOWS_DIR,
  evaluateJob,
  jobOf,
  readText,
  type WorkflowDoc,
} from './release-publish-intent-model.ts';
import { runExtractedStep } from './release-publish-intent-shell.ts';
import type { IntentHarness } from './release-publish-intent-harness.ts';

export function registerScenarios(ctx: IntentHarness): void {
  const { scenario, paths, release, ci, scratch } = ctx;
  scenario('push-merge-ci-success-never-publish', 'NONE', () => {
    const problems: string[] = [];
    const triggersOf = (doc: WorkflowDoc): string[] => Object.keys(doc.on ?? {});
    const releaseTriggers = triggersOf(release.doc);
    if (releaseTriggers.length !== 1 || releaseTriggers[0] !== 'workflow_dispatch') {
      problems.push(`release triggers ${JSON.stringify(releaseTriggers)} != [workflow_dispatch]`);
    }
    const releaseFile = paths.releasePath ?? DEFAULT_RELEASE_WORKFLOW;
    for (const file of readdirSync(WORKFLOWS_DIR)) {
      const path = join(WORKFLOWS_DIR, file);
      if (path === releaseFile) continue;
      const text = readText(path);
      if (/autoflow-release/u.test(text)) problems.push(`${file} references autoflow-release.yml`);
      if (/gh\s+workflow\s+run/u.test(text)) problems.push(`${file} can dispatch another workflow`);
    }
    for (const [name, job] of Object.entries(release.doc.jobs ?? {})) {
      if ((job.if ?? '').includes('workflow_run')) {
        problems.push(`job ${name} reads github.event.workflow_run`);
      }
    }
    const ciTriggers = triggersOf(ci.doc);
    if (!ciTriggers.includes('push') || !ciTriggers.includes('workflow_dispatch')) {
      problems.push(`CI triggers changed unexpectedly: ${JSON.stringify(ciTriggers)}`);
    }
    return {
      observed: problems.length === 0 ? 'NO RELEASE PATH OUTSIDE DISPATCH' : 'REGRESSION',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // ── 2. Full-qualification dispatch cannot publish ───────────────────────
  scenario('full-qualification-dispatch-never-publish', 'NONE', () => {
    const problems: string[] = [];
    const dispatchBlock = (release.doc.on?.workflow_dispatch ?? {}) as {
      inputs?: Record<string, unknown>;
    };
    if (dispatchBlock.inputs?.full_qualification !== undefined) {
      problems.push('release must not accept a full_qualification input');
    }
    if (/autoflow-release|workflow_run/u.test(ci.text)) {
      problems.push('CI references the release workflow or workflow_run');
    }
    const releaseJob = jobOf(release.doc, 'release');
    const baseContext = {
      'github.event_name': 'workflow_dispatch',
      'inputs.operation': 'publish',
      'needs.dispatch-guard.result': 'success',
      'needs.release-gate.result': 'success',
    };
    if (!evaluateJob(releaseJob, baseContext)) {
      problems.push('release job does not run under an all-green publish dispatch');
    }
    if (evaluateJob(releaseJob, { ...baseContext, 'inputs.operation': '' })) {
      problems.push('release job runs without an explicit operation');
    }
    return {
      observed: problems.length === 0 ? 'NO RELEASE PATH FROM A QUALIFICATION' : 'REGRESSION',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // ── 3. CI failure cannot publish (no auto path exists at all) ───────────
  scenario('ci-failure-never-publish', 'NONE', () => {
    const problems: string[] = [];
    const onJson = JSON.stringify(release.doc.on ?? {});
    if (onJson.includes('workflow_run')) problems.push('workflow_run trigger present');
    for (const [name, job] of Object.entries(release.doc.jobs ?? {})) {
      if ((job.if ?? '').includes('workflow_run')) {
        problems.push(`job ${name} still gates on a CI run event`);
      }
    }
    if (release.text.includes('github.event.workflow_run')) {
      problems.push('a workflow_run expression survived');
    }
    return {
      observed: problems.length === 0 ? 'NO AUTO PATH' : 'REGRESSION',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // ── 4. Empty/unknown operation fails closed ─────────────────────────────
  scenario('operation-missing-or-unknown-is-refused', 'DENY', () => {
    const problems: string[] = [];
    const dispatchBlock = (release.doc.on?.workflow_dispatch ?? {}) as {
      inputs?: Record<
        string,
        { default?: unknown; required?: unknown; type?: unknown; options?: unknown }
      >;
    };
    const operationInput = dispatchBlock.inputs?.operation;
    if (!operationInput) problems.push('no operation input declared');
    else {
      if (operationInput.required !== true) problems.push('operation must be required');
      if (operationInput.type !== 'choice') problems.push('operation must be a choice input');
      if (
        !Array.isArray(operationInput.options) ||
        operationInput.options.join(',') !== 'repoint,publish'
      ) {
        problems.push(
          `operation options must be exactly repoint,publish, got ${JSON.stringify(operationInput.options)}`,
        );
      }
      if ('default' in operationInput) {
        problems.push('operation must not declare a default');
      }
      if ((operationInput.options as unknown[])[0] === 'publish') {
        problems.push('the initial choice must not be publish');
      }
    }
    for (const operation of ['', 'deploy', 'PUBLISH', '  ']) {
      const run = runExtractedStep(
        release.doc,
        'dispatch-guard',
        'Require an explicit',
        { OPERATION: operation },
        { cwd: scratch },
      );
      if (run.status === 0) problems.push(`operation '${operation}' was accepted`);
    }
    for (const operation of ['publish', 'repoint']) {
      const run = runExtractedStep(
        release.doc,
        'dispatch-guard',
        'Require an explicit',
        { OPERATION: operation },
        { cwd: scratch },
      );
      if (run.status !== 0) problems.push(`operation '${operation}' was refused`);
    }
    return {
      observed: problems.length === 0 ? 'DENY (guard exit 1)' : 'NOT DENIED',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });
}

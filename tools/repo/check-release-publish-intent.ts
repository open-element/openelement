// Module split: the harness is one evaluation over one workflow document — trigger surface, guard conditions and extracted shell steps must agree for the Continuous-Integration / Explicit-Release-Intent / Automated-Verified-Publishing claim to hold — so the evaluation stays one entry with cohesive stage modules behind it (model, extracted-step shell, shared harness context, and per-group scenario rows); the boundary is unchanged: nothing real happens: it reads .github/workflows/autoflow-release.yml plus the CI workflow, executes extracted steps under a fake gh/npm on PATH, and performs no publish, tag or GitHub Release.
/**
 * Explicit-release-intent harness (Q-Release, WP3).
 *
 * Proves the owner policy — Continuous Integration · Explicit Release Intent ·
 * Automated Verified Publishing — without any real npm publish, tag or GitHub
 * Release. It reads .github/workflows/autoflow-release.yml (and the CI
 * workflow whose evidence the publish path consumes) and evaluates:
 *
 *   - the trigger surface: the only trigger is workflow_dispatch, so a push,
 *     a merge, a version-bump commit or an AutoFlow CI success can never
 *     enter the release path (the former `workflow_run` trigger is gone and
 *     no other workflow can invoke this one);
 *   - the guard conditions: the `operation` input (choice, required, no
 *     publish-implying default), the dispatch-guard refusal on empty/unknown
 *     operations, and the job-level `if:` chain (publish-side jobs only under
 *     an explicit operation=publish, repoint only under operation=repoint);
 *   - the extracted shell steps, executed under a fake `gh`/`npm` on PATH:
 *     main+SHA candidate binding, same-SHA CI evidence discovery (run
 *     discovered over the API, never supplied; the exact thirteen job
 *     instances of the shared qualification definition — sha-guard plus the
 *     nine qualification IDs / twelve instances — must each appear once and
 *     conclude success; a missing or duplicated instance, an unexpected
 *     instance, a partial listing, or a failed/cancelled/skipped required
 *     instance ⇒ refusal). A real Base run is a DIFFERENT listing: the guard +
 *     four base jobs conclude success and the five heavy jobs appear once each
 *     by bare job ID, skipped, because a job skipped by its job-level `if:`
 *     never expands its matrix — ten instances, not thirteen. That exact shape
 *     is skipped as non-evidence (softly, with a notice); any other ten-instance
 *     listing is malformed and refused. The release-gate requirement, the
 *     pre-publish re-verification, publish-vs-repoint separation, and registry
 *     truthfulness (E404 = confirmed absent = the only publish candidate; any
 *     other query error — E403 included — is a refusal, never read as "not
 *     yet published") are also evaluated here.
 *
 * The negative matrix this harness evaluates:
 *   push to main → CI runs, no publish; merge/version-bump commit → no
 *   publish; CI success → no publish; CI failure → no publish;
 *   full-qualification dispatch → no publish; manual publish with wrong SHA →
 *   DENY; manual publish with missing CI evidence → DENY; manual publish with
 *   a skipped required job → DENY; manual publish with a Base-only dispatch
 *   (run-level green, heavy instances skipped) → DENY; manual publish with a
 *   complete thirteen-instance dispatch → ELIGIBLE, including when a newer
 *   Base-only dispatch also exists for the SHA; a newer failed Full attempt is
 *   never bypassed for an older green run; manual publish with a missing
 *   matrix leg, a duplicated instance, an unexpected instance or a non-success
 *   sha-guard → DENY; manual publish with a failed release gate → DENY; manual
 *   publish with all gates satisfied → ELIGIBLE (evaluated, never executed);
 *   manual repoint to an existing version → REPOINT ONLY; manual repoint to a
 *   nonexistent version → DENY. The post-publish read-back must keep
 *   `always()` so a failed publish still records registry-state forensics.
 *
 * The embedded condition evaluator deliberately supports only the operators
 * this workflow's guards use (&&, ||, ==, !=, !, parentheses, string
 * literals, true/false, always(), dotted refs). Anything else throws — the
 * harness fails closed instead of guessing.
 *
 * The split modules:
 *   - release-publish-intent-model.ts — workflow vocabulary, guard evaluator,
 *     workflow load/job/step lookup;
 *   - release-publish-intent-shell.ts — extracted-step execution under the
 *     fake gh/npm and the GitHub-API fixtures;
 *   - release-publish-intent-harness.ts — scratch checkout, fake-bin state,
 *     shared fixture builders and the scenario registrar;
 *   - release-publish-intent-scenarios-*.ts — the matrix rows grouped by
 *     concern (trigger/guards, CI evidence, dispatch, registry, contract).
 *
 * CLI:
 *   node tools/repo/check-release-publish-intent.ts [--scenario=<id>]
 *        [--release-workflow=<path>] [--ci-workflow=<path>]
 * Exit 0 = every evaluated scenario behaved as required; 1 = at least one
 * mismatch (also what a mutated workflow copy yields).
 */

import { writeFileSync } from 'node:fs';
import process from 'node:process';
import { emitSummary, reportPathArg } from './checker-io.ts';
import { type HarnessPaths, createIntentHarness } from './release-publish-intent-harness.ts';
import { type ScenarioOutcome } from './release-publish-intent-model.ts';
import { registerScenarios as registerContractScenarios } from './release-publish-intent-scenarios-contract.ts';
import { registerScenarios as registerDispatchScenarios } from './release-publish-intent-scenarios-dispatch.ts';
import { registerScenarios as registerEvidenceScenarios } from './release-publish-intent-scenarios-evidence.ts';
import { registerScenarios as registerRegistryScenarios } from './release-publish-intent-scenarios-registry.ts';
import { registerScenarios as registerTriggerScenarios } from './release-publish-intent-scenarios-trigger.ts';

export {
  DEFAULT_CI_WORKFLOW,
  DEFAULT_RELEASE_WORKFLOW,
  evaluateCondition,
  evaluateJob,
  repoRoot,
  type ConditionContext,
  type ConditionValue,
  type Expectation,
  type ScenarioOutcome,
} from './release-publish-intent-model.ts';
export type { HarnessPaths } from './release-publish-intent-harness.ts';

// ---------------------------------------------------------------------------
// Matrix
// ---------------------------------------------------------------------------

export function runMatrix(paths: HarnessPaths = {}, scenarioId?: string): ScenarioOutcome[] {
  const harness = createIntentHarness(paths, scenarioId);
  registerTriggerScenarios(harness);
  registerEvidenceScenarios(harness);
  registerDispatchScenarios(harness);
  registerRegistryScenarios(harness);
  registerContractScenarios(harness);
  const outcomes = harness.finish();
  if (scenarioId !== undefined && outcomes.length === 0) {
    throw new Error(`unknown scenario "${scenarioId}"`);
  }
  return outcomes;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function formatOutcome(outcome: ScenarioOutcome): string {
  const status = outcome.ok ? 'OK  ' : 'FAIL';
  const detail = outcome.detail ? ` — ${outcome.detail}` : '';
  return `${status} ${outcome.id}: expected ${outcome.expectation}, observed ${outcome.observed}${detail}`;
}

function main(): void {
  const args = process.argv.slice(2);
  const flag = (name: string): string | undefined => {
    const entry = args.find((arg) => arg.startsWith(`--${name}=`));
    return entry?.slice(`--${name}=`.length);
  };
  const releasePath = flag('release-workflow');
  const ciPath = flag('ci-workflow');
  const scenarioId = flag('scenario');
  const reportPath = reportPathArg(args);
  const outcomes = runMatrix({
    ...(releasePath ? { releasePath } : {}),
    ...(ciPath ? { ciPath } : {}),
  });
  const selected = scenarioId ? outcomes.filter((outcome) => outcome.id === scenarioId) : outcomes;
  if (selected.length === 0) {
    console.error(
      `unknown scenario "${scenarioId}"; known: ${outcomes.map((outcome) => outcome.id).join(', ')}`,
    );
    process.exit(2);
  }
  // The full scenario matrix is the detailed report, not stdout content: a
  // passing check prints one summary line, and `--report <path>` moves the
  // matrix into a file artifact.
  if (reportPath !== undefined) {
    writeFileSync(reportPath, `${selected.map(formatOutcome).join('\n')}\n`, 'utf8');
  }
  const failed = selected.filter((outcome) => !outcome.ok);
  if (failed.length > 0) {
    for (const outcome of failed) console.error(formatOutcome(outcome));
    console.error(
      `release-intent matrix: ${selected.length - failed.length}/${selected.length} scenario(s) behaved as required.`,
    );
    process.exit(1);
  }
  emitSummary(
    `release-intent matrix: ${selected.length}/${selected.length} scenario(s) behaved as required.`,
  );
}

if (import.meta.main) main();

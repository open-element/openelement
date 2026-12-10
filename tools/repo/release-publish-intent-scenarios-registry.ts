/**
 * release-publish-intent-scenarios-registry.ts — the repoint and registry scenarios of the explicit-release-intent harness:
 * repoint writes only dist-tags, an unverifiable registry answer (network
 * error, E403) cannot authorize a tag write.
 *
 * Registered into the runMatrix scenario sequence by
 * tools/repo/check-release-publish-intent.ts; the scenario bodies are the
 * original matrix rows, moved verbatim behind a shared harness context.
 */

import { writeFileSync } from 'node:fs';
import { evaluateJob, jobOf } from './release-publish-intent-model.ts';
import { VERSION, fakeEnv, readNpmLog, runExtractedStep } from './release-publish-intent-shell.ts';
import type { IntentHarness } from './release-publish-intent-harness.ts';

export function registerScenarios(ctx: IntentHarness): void {
  const { scenario, release, scratch, bin, ghDir } = ctx;

  // ── 10. Repoint to an existing version: dist-tag writes only ────────────
  scenario('manual-repoint-existing-version-repoints-only', 'REPOINT_ONLY', () => {
    const problems: string[] = [];
    const repointJob = jobOf(release.doc, 'repoint');
    for (const step of repointJob.steps ?? []) {
      const body = step.run ?? '';
      if (/\bnpm\s+publish\b|publish:npm|--provenance\b/u.test(body)) {
        problems.push(`repoint step "${step.name}" can publish`);
      }
      if (/\bgh\s+release\b/u.test(body))
        problems.push(`repoint step "${step.name}" can create a Release`);
      if (/\bgit\s+tag\b/u.test(body))
        problems.push(`repoint step "${step.name}" can create a tag`);
    }
    const publishContext = {
      'github.event_name': 'workflow_dispatch',
      'inputs.operation': 'publish',
      'needs.dispatch-guard.result': 'success',
    };
    if (evaluateJob(repointJob, publishContext))
      problems.push('repoint runs under operation=publish');
    bin.setNpm({ present: ['router', 'ui'] });
    writeFileSync(bin.logPath, '');
    const run = runExtractedStep(
      release.doc,
      'repoint',
      'Re-point the channel tag',
      { OPERATION: 'repoint', TAG: 'alpha', INPUT_VERSION: VERSION, INPUT_PACKAGES: 'router,ui' },
      { cwd: scratch, pathPrefix: bin.dir, extraEnv: fakeEnv(bin, ghDir) },
    );
    if (run.status !== 0) problems.push(`a valid repoint was refused: ${run.stderr.trim()}`);
    const log = readNpmLog(bin).trim().split('\n').filter(Boolean);
    const expected = [
      `dist-tag add @openelement/router@${VERSION} alpha`,
      `dist-tag add @openelement/ui@${VERSION} alpha`,
    ];
    if (JSON.stringify(log.sort()) !== JSON.stringify(expected.sort())) {
      problems.push(`repoint issued unexpected registry writes: ${JSON.stringify(log)}`);
    }
    return {
      observed: problems.length === 0 ? 'REPOINT ONLY (dist-tag writes)' : 'NOT SEPARATED',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });

  // ── 11. Repoint to a nonexistent version is refused before any write ────
  scenario('manual-repoint-nonexistent-version-is-refused', 'DENY', () => {
    const problems: string[] = [];
    for (const [label, options] of [
      ['absent version', { present: ['router'], absent: ['ui'] }],
      ['unverifiable query', { present: ['router'], error: ['ui'] }],
      ['mismatched registry answer', { present: ['router'], mismatch: ['ui'] }],
    ] as const) {
      bin.setNpm(options);
      writeFileSync(bin.logPath, '');
      const run = runExtractedStep(
        release.doc,
        'repoint',
        'Re-point the channel tag',
        { OPERATION: 'repoint', TAG: 'alpha', INPUT_VERSION: VERSION, INPUT_PACKAGES: 'router,ui' },
        { cwd: scratch, pathPrefix: bin.dir, extraEnv: fakeEnv(bin, ghDir) },
      );
      if (run.status === 0) problems.push(`${label} was accepted`);
      if (readNpmLog(bin).trim() !== '') problems.push(`${label} still wrote a dist-tag`);
    }
    bin.setNpm({ present: ['router', 'ui'] });
    writeFileSync(bin.logPath, '');
    const missingInputs = runExtractedStep(
      release.doc,
      'repoint',
      'Re-point the channel tag',
      { OPERATION: 'repoint', TAG: 'alpha', INPUT_VERSION: VERSION, INPUT_PACKAGES: '' },
      { cwd: scratch, pathPrefix: bin.dir, extraEnv: fakeEnv(bin, ghDir) },
    );
    if (missingInputs.status === 0)
      problems.push('a repoint without a package subset was accepted');
    if (readNpmLog(bin).trim() !== '') problems.push('a refused repoint still wrote a dist-tag');
    return {
      observed: problems.length === 0 ? 'DENY (no side effect)' : 'NOT DENIED',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });
  // ── 12. Registry query errors are never read as "not yet published" ─────
  scenario('registry-error-is-never-absent', 'DENY', () => {
    const problems: string[] = [];
    for (const failure of ['error', 'forbidden'] as const) {
      bin.setNpm({ present: ['router'], [failure]: ['ui'] });
      writeFileSync(bin.logPath, '');
      const repointRun = runExtractedStep(
        release.doc,
        'repoint',
        'Re-point the channel tag',
        {
          OPERATION: 'repoint',
          TAG: 'alpha',
          INPUT_VERSION: VERSION,
          INPUT_PACKAGES: 'router,ui',
        },
        { cwd: scratch, pathPrefix: bin.dir, extraEnv: fakeEnv(bin, ghDir) },
      );
      if (repointRun.status === 0)
        problems.push(`repoint accepted an unverifiable registry answer (${failure})`);
      if (readNpmLog(bin).trim() !== '')
        problems.push(`repoint wrote a dist-tag after a query ${failure}`);
    }
    return {
      observed: problems.length === 0 ? 'DENY (error/E403 ≠ absent)' : 'NOT DENIED',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });
}

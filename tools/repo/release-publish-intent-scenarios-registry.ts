/**
 * release-publish-intent-scenarios-registry.ts — the repoint and registry scenarios of the explicit-release-intent harness:
 * repoint writes only dist-tags, an unverifiable registry answer (network
 * error, E403) is never read as absent, and E404 is the only publish candidate.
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
  const { scenario, release, scratch, bin, ghDir, detectRun } = ctx;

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
    const errorRun = detectRun({
      present: ['protocol', 'element', 'compiler', 'router', 'ui'],
      error: ['create'],
    });
    if (errorRun.status === 0) problems.push('a network error was treated as a publish candidate');
    if (errorRun.output.includes('already_published=false')) {
      problems.push('a publish set was emitted despite the query error');
    }
    // E403 is not E404: auth/token-scope refusals and rate limits must never be
    // read as a confirmed absence (nor as an existing version on the repoint
    // side). The publish path's own post-E403 registry re-check lives in
    // publish:npm; this row pins the workflow's classification of the same
    // answer.
    const forbiddenRun = detectRun({
      present: ['protocol', 'element', 'compiler', 'router', 'ui'],
      forbidden: ['create'],
    });
    if (forbiddenRun.status === 0) problems.push('an E403 was treated as a publish candidate');
    if (forbiddenRun.output.includes('already_published=false')) {
      problems.push('a publish set was emitted despite the E403');
    }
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

  // ── 13. Confirmed-absent (E404) is the only publish candidate ───────────
  scenario('confirmed-absent-version-is-a-publish-candidate', 'ELIGIBLE', () => {
    const problems: string[] = [];
    const partial = detectRun({
      present: ['protocol', 'element', 'compiler', 'router', 'create'],
      absent: ['ui'],
    });
    if (partial.status !== 0) problems.push(`E404 handling failed: ${partial.stderr.trim()}`);
    if (
      !partial.output.includes('already_published=false') ||
      !partial.output.includes('packages=ui')
    ) {
      problems.push(
        `confirmed-absent package did not become the publish set: ${partial.output.trim()}`,
      );
    }
    const allAbsent = detectRun({
      absent: ['protocol', 'element', 'compiler', 'router', 'create', 'ui'],
    });
    if (allAbsent.status !== 0) problems.push(`all-absent run failed: ${allAbsent.stderr.trim()}`);
    const allPresent = detectRun({
      present: ['protocol', 'element', 'compiler', 'router', 'create', 'ui'],
    });
    if (!allPresent.output.includes('already_published=true')) {
      problems.push('an already-published version was not skipped');
    }
    const mismatch = detectRun({
      present: ['protocol', 'element', 'compiler', 'router', 'ui'],
      mismatch: ['create'],
    });
    if (mismatch.status === 0) problems.push('a mismatched registry answer was published over');
    return {
      observed: problems.length === 0 ? 'ELIGIBLE (confirmed-absent only)' : 'FORWARD',
      ok: problems.length === 0,
      detail: problems.join('; '),
    };
  });
}

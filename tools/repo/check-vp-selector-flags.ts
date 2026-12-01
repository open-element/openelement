/**
 * Fail closed on package-qualified `vp run` invocations that cannot report
 * "I matched nothing".
 *
 * The hazard this check exists for: `vp run <pkg>#<task>` resolves the
 * package part by exact package NAME and, when no package carries that name,
 * prints nothing and exits 0. A CI step can therefore address a package that
 * does not exist (a rename, a typo, a copied line) and the job still goes
 * green — the gate never ran. Measured against the vendored vp 1.0.0:
 *
 *   vp run @openelement/does-not-exist#test                  → exit 0, no output
 *   vp run --fail-if-no-match @openelement/does-not-exist#test → exit 0, no output
 *   vp run --no-cache --fail-if-no-match --filter @openelement/does-not-exist test
 *                                                            → exit 1, "No packages matched the filter"
 *
 * The middle line is the reason this check requires the EFFECTIVE form, not
 * the flag's presence. `--fail-if-no-match` is documented as a property of
 * `--filter`; on the `pkg#task` specifier form it is inert, so a flagged
 * specifier is exactly as silent as an unflagged one — and a check that called
 * it "protected" would wave the regression through. The fail-closed selection
 * is the `--filter` form plus the flag; the pair is what this scan verifies.
 *
 * Rules, applied to the gate surfaces a hand-written `vp run` can live in —
 * `.github/**` (workflow `run:` steps via the YAML AST with exact line
 * positions, plus every other file scanned linewise), `.githooks/**`, and the
 * package.json `scripts` of every workspace member and of the root manifest:
 *
 *   1. specifier-form a package-qualified invocation must select with
 *                    `--filter`/`-F`. The `pkg#task` specifier form is always a
 *                    violation — the flag cannot work on it, so a rename or a
 *                    typo stays a silent exit 0. The fix is the filter form;
 *                    "add the flag" is not a fix and is never advised for this
 *                    form. The violation text says whether the specifier
 *                    resolves today, why a path-shaped one could never
 *                    dispatch, and which half is unknown.
 *   2. no-flag       a `--filter`/`-F` selection must carry
 *                    `--fail-if-no-match`, or the filter's "matched nothing"
 *                    is silent too. Bare root tasks (`vp run fmt`) are not
 *                    package-qualified: they dispatch against the root
 *                    workspace package, always match, and are exempt.
 *   3. no-task       a `--filter` selection must also name a task. A filter
 *                    matches packages, not tasks, so a command with no task
 *                    token can still green without running the intended step.
 *
 * The canonical proof form also carries `--no-cache`. That is a gate/evidence
 * property, not part of fail-closed selection: this scan enforces filter +
 * flag (+ task), while the contract drift guard requires the full documented
 * argv (tools/repo/vp-run-form.ts is the shared parser for both).
 *
 * The executable is recognised by basename, so a path-prefixed invocation
 * (`node_modules/.bin/vp run …` in a git hook, which inherits no
 * node_modules/.bin PATH) is scanned exactly like a bare `vp run …`; the
 * matcher used to look for the literal token `vp` and reported a clean scan
 * over that whole form.
 *
 * An invocation that genuinely must not fail on no-match opt-out is exempted
 * by a written reason on the same line, or on any line of the same YAML step /
 * JSON script value:
 *
 *   vp run --filter @openelement/optional task  # vp-selector-flags-allow: <reason>
 *
 * The reason is mandatory: a bare marker does not exempt. Exemptions are
 * counted and printed, never silently dropped. This is deliberately a
 * different axis from `--fail-if-no-match`: the flag is the default, the
 * annotation is the reviewed exception.
 *
 * Single ownership: the flag is not injected here and no call site is
 * rewritten by this check. Every vp invocation the repository's own tooling
 * spawns goes through tools/repo/vp-dispatch.ts `vpTaskArgv`, which builds
 * `vp run --no-cache --fail-if-no-match --filter <pkg> <task>` for every gate
 * step and generator task — the flag is unconditional there, so a gate list
 * cannot omit it. This scan is the tripwire for the call sites that are *not*
 * tooling-spawned (workflow `run:` steps, hooks, package.json scripts), because
 * those are the only places the argv can be written by hand. The two halves
 * are complementary: one owner for the argv, one check for the hand-written
 * surface.
 *
 * The `pkg#task` short form is not scanned as an invocation when it appears in
 * a gate.ts step list (`node tools/repo/gate.ts @openelement/www#build`): that
 * notation is internal gate wiring, and gate.ts translates each step into the
 * fail-closed `--filter` argv. It is legal there and only there. This scanner
 * looks for `vp run`, so a gate step list is not mistaken for one, and the
 * contract's derived gate table documents the distinction.
 *
 * CLI:
 *   node tools/repo/check-vp-selector-flags.ts [--root=<dir>]
 * Exit 0 = every scanned invocation is fail-closed; 1 = at least one
 * violation (printed with file:line and the offending invocation).
 */

import { writeFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { emitSummary, reportPathArg } from './checker-io.ts';
import type { Violation } from './check-vp-selector-flags-parse.ts';
import { scanRepository } from './check-vp-selector-flags-scan.ts';
import { ALLOW_MARKER, EFFECTIVE_FORM } from './check-vp-selector-flags-parse.ts';

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function formatViolation(violation: Violation): string {
  const where = violation.line > 0 ? `${violation.file}:${violation.line}` : violation.file;
  return `${where}: ${violation.kind}: ${violation.detail}\n    ${violation.invocation}`;
}

async function main(): Promise<void> {
  const arg = process.argv.slice(2).find((token) => token.startsWith('--root='));
  const repoRoot =
    arg !== undefined
      ? arg.slice('--root='.length)
      : fileURLToPath(new URL('../..', import.meta.url));
  const report = await scanRepository(repoRoot);
  // The exemption inventory is the detailed report, not stdout content: the
  // summary line already carries the exemption count, and `--report <path>`
  // moves the per-exemption detail into a file artifact.
  const reportPath = reportPathArg(process.argv.slice(2));
  if (reportPath !== undefined) {
    const lines = report.exemptions.map(
      (exemption) => `exempt ${exemption.file}:${exemption.line}: ${exemption.reason}`,
    );
    writeFileSync(reportPath, `${lines.join('\n')}\n`, 'utf8');
  }
  if (report.violations.length > 0) {
    console.error(
      `vp-selector-flags: ${report.violations.length} package-qualified invocation(s) cannot report a no-match:`,
    );
    for (const violation of report.violations) console.error(formatViolation(violation));
    console.error(
      `vp-selector-flags: use '${EFFECTIVE_FORM}', or exempt with '# ${ALLOW_MARKER} <reason>'.`,
    );
    process.exit(1);
  }
  if (report.qualifiedCount === 0) {
    console.error(
      'vp-selector-flags: found no package-qualified vp run invocation at all — refusing to ' +
        'report a vacuous pass on a scan that read nothing.',
    );
    process.exit(1);
  }
  emitSummary(
    `vp-selector-flags: ${report.protectedCount}/${report.qualifiedCount} package-qualified ` +
      `invocation(s) use the fail-closed --filter form, ${report.exemptions.length} exemption(s), ` +
      `${report.filesScanned} file(s) scanned.`,
  );
}

if (import.meta.main) await main();

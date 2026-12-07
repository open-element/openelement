/**
 * check-browser-entry-graph.ts — the M10-P1 browser-entry module-graph checker.
 *
 * Reads one or more `oe-browser-entry-graph.json` artifacts emitted by the
 * router client build (`packages/router/src/vite/internal/browser-entry-graph.ts`)
 * and evaluates the artifact's structural integrity chain plus the LIVE
 * predicates on each. The historical P1 predicate — no production browser
 * entry LOADS the generic Part Program executor's entry modules — RETIRED
 * empty on 2026-12-08 (audit RK-01): the executor it named was deleted in
 * Alpha17, so the denylist could never match and its MET was vacuous. The
 * retired table and its digest stay in the artifact as a fail-closed revision
 * marker (a pre-retirement artifact is UNPROVEN `gate-list-drift`, never MET).
 * The live gate is the Hono-absence predicate (the browser dependency graph
 * must not introduce Hono — no module of the `hono` PACKAGE, matched by
 * package identity, may be rendered into a chunk the browser can reach over
 * static, dynamic or implicit edges).
 *
 * Read-only by construction: it opens the artifact files it is given, prints a
 * verdict, and exits. It writes nothing, has no registry state, and — on
 * purpose — no embedded app list, no `--all`, no baseline, no allowlist, no
 * `--update`, and no severity/scope flag. Which production apps are covered is
 * a claim of the evidence record, not of this tool; the tool judges exactly
 * the artifacts it is handed and refuses to claim completeness for anything
 * else.
 *
 * The verdict is RECOMPUTED from the artifact's emitted chunk facts by the
 * shared evaluator (the writer's summary is only cross-checked for
 * self-consistency, never trusted). Consequences, all fail-closed:
 *
 * - missing file, unreadable JSON, foreign/older schema, `status:
 *   "incomplete"`, malformed fields, absolute/query/backslash ids, dangling
 *   chunk references, unreachable chunks, ambiguous module/chunk attribution,
 *   an unparsed entry/chunk facade, a pre-retirement executor-entry
 *   table/digest (`gate-list-drift`), or a summary that disagrees with the
 *   chunk facts → `UNPROVEN`, exit 2. Evidence cannot be claimed from an
 *   artifact that cannot carry it.
 * - at least one `hono`-package module rendered into a browser-reachable chunk
 *   → `VIOLATED`, exit 1.
 * - otherwise → `MET`, exit 0 for that artifact.
 *
 * Report-only categories (executor support, server-private, authoring,
 * generated-leaf surface), parsed-only executor residues (always empty since
 * the predicate retired) and parsed-only Hono residues (a Hono module the build
 * parsed but rendered into no reachable chunk) are carried into `--json` and
 * the `--report <path>` artifact, but they never change the verdict.
 *
 * Output discipline: stdout is a data channel. A passing human-mode run prints
 * exactly one summary line (through tools/repo/checker-io.ts, the single
 * stdout writer the static gate holds every check-*.ts file to); failing
 * artifacts name their path and expectation on stderr; `--json` emits its
 * documented multi-line machine document.
 *
 * Exit codes: 0 = every supplied artifact MET; 1 = at least one VIOLATED (a
 * loaded Hono module); 2 = no VIOLATED artifact but at least one UNPROVEN
 * (including a missing or unreadable artifact), or a CLI usage error.
 *
 * Threat model — what this checker can and cannot say:
 *
 * - The artifact is TRUSTED BUILD OUTPUT, not authenticated JSON. Recomputing
 *   the summary and cross-checking the writer's copy catches writer bugs,
 *   truncated/partial captures, a structurally inconsistent chunk table, and
 *   non-canonical id spellings (empty segments, `.`/`..`, trailing `/`) that
 *   would otherwise bypass the exact-identity checks by accident.
 * - It cannot authenticate provenance: an actor able to write the artifact can
 *   write a coherent MET document (all chunk facts, summary and canonical ids
 *   agreeing), and nothing in this read-only checker detects that. Do not read
 *   a green checker run as an authentication of the input; the trust comes
 *   from the build/CI provenance and the evidence record's exact-SHA, clean
 *   tree and artifact hash.
 * - The writer never fails or re-codes a build; instrumentation problems are
 *   surfaced here as UNPROVEN, not as a build-policy change.
 *
 * Usage:
 *   node tools/repo/check-browser-entry-graph.ts <artifact.json...> [--json] [--report <path>]
 */

import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { emitMachinePayload, emitSummary, reportPathArg } from './checker-io.ts';
import type {
  BrowserEntryGraphEvaluation,
  BrowserEntryGraphHonoEvaluation,
  BrowserEntryGraphViolation,
} from '../../packages/router/src/vite/internal/browser-entry-graph-artifact.ts';
import { readBrowserEntryGraph } from './browser-entry-graph-reader.ts';

/** One artifact's checker result, as printed and as serialized by `--json`. */
export interface BrowserEntryGraphCheckResult extends BrowserEntryGraphEvaluation {
  /** The artifact path exactly as the caller supplied it. */
  path: string;
  /** Loaded `hono`-package modules (a non-empty list means VIOLATED). */
  honoViolations: BrowserEntryGraphViolation[];
  /** Report-only: parsed Hono modules rendered into no reachable chunk. */
  parsedOnlyHonoResidues: string[];
}

/** The deterministic `--json` document (no timestamps, no absolute paths of its own). */
export interface BrowserEntryGraphCheckReport {
  format: 'openelement.browser-entry-graph-check/1';
  artifacts: BrowserEntryGraphCheckResult[];
  /** 0 = all MET; 1 = any VIOLATED; 2 = any UNPROVEN / usage error. */
  exitCode: 0 | 1 | 2;
  summary: { met: number; violated: number; unproven: number };
}

/** Output sink, injectable so the tools tests can assert exact text. */
export interface BrowserEntryGraphCheckerIo {
  /** The single human summary line (the stdout data channel). */
  summary: (line: string) => void;
  /** The `--json` machine payload (a multi-line document by documented contract). */
  machine: (text: string) => void;
  stderr: (text: string) => void;
  /** The process working directory (artifact paths resolve against it, like any CLI). */
  cwd: string;
}

/** The CLI usage line. */
export const BROWSER_ENTRY_GRAPH_USAGE =
  'usage: node tools/repo/check-browser-entry-graph.ts <artifact.json...> [--json] [--report <path>]';

/**
 * Map per-artifact verdicts to the process exit code. Violations dominate (a
 * proven VIOLATED artifact is evidence of a violation regardless of the other
 * artifacts); an implicit artifact always blocks a MET claim; zero artifacts is
 * a usage error (2), never a vacuous pass.
 */
function summarizeExitCode(results: readonly BrowserEntryGraphCheckResult[]): 0 | 1 | 2 {
  if (results.length === 0) return 2;
  if (results.some((result) => result.verdict === 'VIOLATED')) return 1;
  if (results.some((result) => result.verdict === 'UNPROVEN')) return 2;
  return 0;
}

/** Human-readable verdict block for one artifact. */
function formatHumanResult(result: BrowserEntryGraphCheckResult): string[] {
  const lines: string[] = [];
  const label = result.verdict;
  if (label === 'MET') {
    lines.push(
      `MET       ${result.path} (${result.loadedModuleCount} loaded module(s), ` +
        `${result.chunkCount} chunk(s), ${result.islandCount} island(s))`,
    );
  } else if (label === 'VIOLATED') {
    // Only the live Hono predicate can produce VIOLATED: the executor-entry
    // predicate retired empty on 2026-12-08 (audit RK-01).
    lines.push(
      `VIOLATED  ${result.path} — ${result.honoViolations.length} hono module(s) loaded ` +
        `in the browser entry graph`,
    );
    for (const violation of result.honoViolations) {
      const islands =
        violation.islands.length === 0 ? 'entry-level' : `islands: ${violation.islands.join(', ')}`;
      lines.push(`  loaded hono ${violation.moduleId}`);
      lines.push(`    chunk: ${violation.chunkFile} (${islands})`);
    }
  } else {
    lines.push(`UNPROVEN  ${result.path} — ${result.reason ?? 'unknown'}`);
    if (result.detail !== null) lines.push(`  ${result.detail}`);
    lines.push('  an artifact that cannot carry the claim cannot produce evidence');
  }
  if (label !== 'UNPROVEN') {
    const diagnostics = result.diagnostics;
    lines.push(
      `  report-only: executorSupport ${diagnostics.executorSupport.length}, ` +
        `serverPrivate ${diagnostics.serverPrivate.length}, ` +
        `authoring ${diagnostics.authoring.length}, ` +
        `leafSurface ${diagnostics.leafSurface.length}; ` +
        `parsed-only executor residues ${result.parsedOnlyExecutorResidues.length}; ` +
        `parsed-only hono residues ${result.parsedOnlyHonoResidues.length}`,
    );
    if (diagnostics.executorSupport.length > 0) {
      lines.push(`  executorSupport: ${diagnostics.executorSupport.join(', ')}`);
    }
    if (diagnostics.serverPrivate.length > 0) {
      lines.push(`  serverPrivate: ${diagnostics.serverPrivate.join(', ')}`);
    }
    if (diagnostics.authoring.length > 0) {
      lines.push(`  authoring: ${diagnostics.authoring.join(', ')}`);
    }
    if (result.parsedOnlyExecutorResidues.length > 0) {
      lines.push(
        `  parsed-only executor residues: ${result.parsedOnlyExecutorResidues.join(', ')}`,
      );
    }
    if (result.parsedOnlyHonoResidues.length > 0) {
      lines.push(`  parsed-only hono residues: ${result.parsedOnlyHonoResidues.join(', ')}`);
    }
  }
  return lines;
}

/**
 * Run the checker. Exported (not just a main block) so the tools test suite can
 * pin usage errors, exit-code mapping and JSON shape without a subprocess, and
 * one spawned CLI test can pin the real process contract.
 */
export async function runBrowserEntryGraphCheck(
  argv: readonly string[],
  io: BrowserEntryGraphCheckerIo,
): Promise<number> {
  let reportPath: string | undefined;
  try {
    reportPath = reportPathArg(argv);
  } catch (error) {
    io.stderr(
      `check-browser-entry-graph: ${(error as Error).message}\n${BROWSER_ENTRY_GRAPH_USAGE}\n`,
    );
    return 2;
  }
  const artifactPaths: string[] = [];
  let json = false;
  let skipNext = false;
  for (const argument of argv) {
    if (skipNext) {
      // The `--report <path>` value, already consumed by reportPathArg.
      skipNext = false;
      continue;
    }
    if (argument === '--') {
      // `pnpm run browser-graph:check -- <args>` appends a literal `--`
      // separator; it is a CLI convention, not a flag this tool defines.
      continue;
    }
    if (argument === '--json') {
      json = true;
      continue;
    }
    if (argument === '--report') {
      skipNext = true;
      continue;
    }
    if (argument.startsWith('--report=')) {
      continue;
    }
    if (argument.startsWith('-')) {
      io.stderr(
        `check-browser-entry-graph: unknown flag "${argument}"\n${BROWSER_ENTRY_GRAPH_USAGE}\n`,
      );
      return 2;
    }
    artifactPaths.push(argument);
  }
  if (artifactPaths.length === 0) {
    io.stderr(`check-browser-entry-graph: no artifact supplied\n${BROWSER_ENTRY_GRAPH_USAGE}\n`);
    return 2;
  }

  const results: BrowserEntryGraphCheckResult[] = [];
  for (const artifactPath of artifactPaths) {
    const { evaluation } = await readBrowserEntryGraph(resolve(io.cwd, artifactPath));
    // The reader types the evaluation at the P1 shape and synthesizes its own
    // UNPROVEN record for an unreadable artifact; the Hono lists are present
    // only on an evaluation the contract produced, so normalize them here.
    const hono = evaluation as BrowserEntryGraphHonoEvaluation;
    results.push({
      path: artifactPath,
      ...evaluation,
      honoViolations: hono.honoViolations ?? [],
      parsedOnlyHonoResidues: hono.parsedOnlyHonoResidues ?? [],
    });
  }
  const exitCode = summarizeExitCode(results);

  if (json) {
    const report: BrowserEntryGraphCheckReport = {
      format: 'openelement.browser-entry-graph-check/1',
      artifacts: results,
      exitCode,
      summary: {
        met: results.filter((result) => result.verdict === 'MET').length,
        violated: results.filter((result) => result.verdict === 'VIOLATED').length,
        unproven: results.filter((result) => result.verdict === 'UNPROVEN').length,
      },
    };
    io.machine(`${JSON.stringify(report, null, 2)}\n`);
    return exitCode;
  }

  const summary = summaryLine(results);
  if (reportPath !== undefined) {
    const lines: string[] = [];
    for (const result of results) lines.push(...formatHumanResult(result));
    lines.push(summary);
    await writeFile(reportPath, `${lines.join('\n')}\n`, 'utf8');
  }
  if (exitCode === 0) {
    // Output discipline: a passing check prints one summary line and no more.
    io.summary(summary);
    return exitCode;
  }
  // A failing check names the path and the expectation it did not meet; the
  // diagnostics channel is stderr, stdout stays a data channel.
  for (const result of results.filter((candidate) => candidate.verdict !== 'MET')) {
    io.stderr(`${formatHumanResult(result).join('\n')}\n`);
  }
  io.stderr(`${summary}\n`);
  return exitCode;
}

/** The one-line human summary: counts and verdict merged onto a single line. */
function summaryLine(results: readonly BrowserEntryGraphCheckResult[]): string {
  const exitCode = summarizeExitCode(results);
  const verdict =
    exitCode === 0
      ? 'verdict: MET (the supplied artifacts are structurally complete and load no hono module; the executor-entry predicate is retired empty — this is not an app-completeness claim)'
      : exitCode === 1
        ? 'verdict: VIOLATED (at least one artifact loads a hono module)'
        : 'verdict: UNPROVEN (evidence is missing or incomplete; do not claim MET)';
  return (
    `browser-entry-graph: ${results.length} artifact(s) — ` +
    `${results.filter((result) => result.verdict === 'MET').length} MET, ` +
    `${results.filter((result) => result.verdict === 'VIOLATED').length} VIOLATED, ` +
    `${results.filter((result) => result.verdict === 'UNPROVEN').length} UNPROVEN; ${verdict}`
  );
}

/** The real-process IO: every stdout byte flows through the checker-io writer. */
const processIo: BrowserEntryGraphCheckerIo = {
  summary: (line) => emitSummary(line),
  machine: (text) => emitMachinePayload(text),
  stderr: (text) => process.stderr.write(text),
  cwd: process.cwd(),
};

if (import.meta.main) {
  process.exitCode = await runBrowserEntryGraphCheck(process.argv.slice(2), processIo);
}

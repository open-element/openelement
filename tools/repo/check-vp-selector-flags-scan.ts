/**
 * vp dispatch analysis and repository scan: one vp run's verdict, the YAML command extraction, the per-file and whole-repository scan surfaces (GitHub workflows and the gate surface).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Document } from 'yaml';
import { parseVpRunForm, vpRunSpecifier } from './vp-run-form.ts';
import { readWorkspaces } from './workspace-tasks.ts';
import type {
  InvocationContext,
  RunVerdict,
  ScanReport,
  SelectorFacts,
} from './check-vp-selector-flags-parse.ts';
import {
  ALLOW_MARKER,
  EFFECTIVE_FORM,
  FAIL_FLAG,
  FLAG_EXEMPT_WHERE,
  mentionsVpRun,
  splitInvocations,
  vpRunArgv,
} from './check-vp-selector-flags-parse.ts';

/**
 * Why a `pkg#task` specifier is not a fixable selector: the text names what
 * would have run (so a rename/typo is legible) and reminds that the form
 * itself is the defect. Resolution is diagnosis only — the form is a violation
 * whether or not it resolves today.
 */
function specifierDetail(selector: string, facts: SelectorFacts): string {
  const hash = selector.indexOf('#');
  const pkg = selector.slice(0, hash);
  const task = selector.slice(hash + 1);
  const inert =
    `'${selector}' cannot report a no-match: ${FAIL_FLAG} is a property of ` +
    `--filter and is inert on this form; use '${EFFECTIVE_FORM}'`;
  if (pkg.includes('/') && !pkg.startsWith('@')) {
    return `${inert} ('${pkg}' is also a path selector; vp dispatches by exact package NAME, so it would exit 0)`;
  }
  const tasks = facts.packages.get(pkg);
  if (tasks === undefined) {
    return `${inert} (and '${pkg}' names no workspace package, so it exits 0 without running anything)`;
  }
  if (!tasks.has(task)) {
    return `${inert} (and ${pkg} declares no task '${task}')`;
  }
  return `${inert} (this one resolves today; the next rename or typo would not)`;
}

/** Analyze one `vp run …` argv against the workspace facts. */
export function analyzeVpRun(argv: readonly string[], facts: SelectorFacts): RunVerdict {
  // The parser is shared with the contract drift guard: both must agree that
  // only `--filter` + `--fail-if-no-match` is a package-qualified selection the
  // CLI can be handed directly.
  const form = parseVpRunForm(argv);
  const specifier = vpRunSpecifier(form);
  const qualified = form.filterRequested || specifier !== undefined;
  if (!qualified) return { qualified: false, violations: [] };

  const blank = { file: '', line: 0, invocation: '' };
  // The effective-form rule comes first and stands alone: on a `pkg#task`
  // specifier the missing-flag advice would be wrong (the flag does nothing
  // there), so a specifier reports the form defect and nothing else.
  if (specifier !== undefined) {
    return {
      qualified,
      violations: [{ ...blank, kind: 'specifier-form', detail: specifierDetail(specifier, facts) }],
    };
  }
  if (!form.failIfNoMatch) {
    return {
      qualified,
      violations: [
        {
          ...blank,
          kind: 'no-flag',
          detail: `${FLAG_EXEMPT_WHERE} (got ${[...argv].join(' ')})`,
        },
      ],
    };
  }
  if (form.positionals.length === 0) {
    // A filter selects a package; it does not select a task. Without a task
    // token the invocation can match the package and still run nothing, which
    // is the silent-green shape this scan exists to stop.
    return {
      qualified,
      violations: [
        {
          ...blank,
          kind: 'no-task',
          detail: `a --filter selection must name a task (${EFFECTIVE_FORM})`,
        },
      ],
    };
  }
  return { qualified, violations: [] };
}

// ---------------------------------------------------------------------------
// Source scanning
// ---------------------------------------------------------------------------

/**
 * Every `run:` step body that can carry a shell command, anywhere in a parsed
 * YAML document (workflows, reusable workflows, composite actions, anchors),
 * paired with the 1-based line the `run:` key sits on.
 */
export function yamlRuns(text: string): Array<{ command: string; line: number }> {
  const lineCounter = new LineCounter();
  let document: Document;
  try {
    document = parseDocument(text, { lineCounter });
  } catch {
    return [];
  }
  const out: Array<{ command: string; line: number }> = [];
  const visit = (node: unknown): void => {
    if (isMap(node)) {
      for (const pair of node.items) {
        const key = pair.key;
        if (
          isScalar(key) &&
          key.value === 'run' &&
          isScalar(pair.value) &&
          typeof pair.value.value === 'string'
        ) {
          const start = key.range?.[0] ?? 0;
          // A block scalar's content begins on the line after its `run: |`
          // header; a plain `run: cmd` shares the header's line.
          const header = lineCounter.linePos(start).line;
          const offset = pair.value.value.includes('\n') ? 1 : 0;
          out.push({ command: pair.value.value, line: header + offset });
        } else {
          visit(pair.key);
          visit(pair.value);
        }
      }
      return;
    }
    if (isSeq(node)) {
      for (const item of node.items) visit(item);
    }
  };
  visit(document.contents);
  return out;
}

function collectFromLines(
  text: string,
  context: { file: string; markerScope: string; lineOffset?: number },
  facts: SelectorFacts,
  report: ScanReport,
): void {
  const lines = text.split('\n');
  const offset = context.lineOffset ?? 0;
  for (const [index, raw] of lines.entries()) {
    if (!mentionsVpRun(raw)) continue;
    const allow = raw.includes(ALLOW_MARKER);
    for (const tokens of splitInvocations(raw)) {
      const argv = vpRunArgv(tokens);
      if (argv === null) continue;
      record(
        argv,
        {
          file: context.file,
          line: offset + index + 1,
          text: raw,
          markerScope: context.markerScope,
        },
        facts,
        report,
        allow,
      );
    }
  }
}

function record(
  argv: readonly string[],
  context: InvocationContext,
  facts: SelectorFacts,
  report: ScanReport,
  lineHasMarker: boolean,
): void {
  const { qualified, violations } = analyzeVpRun(argv, facts);
  if (!qualified) return;
  report.qualifiedCount += 1;
  if (violations.length === 0) {
    report.protectedCount += 1;
    return;
  }
  const marker = lineHasMarker ? context.text : context.markerScope;
  if (marker.includes(ALLOW_MARKER)) {
    const reason = marker.slice(marker.indexOf(ALLOW_MARKER) + ALLOW_MARKER.length).trim();
    if (reason !== '') {
      report.exemptions.push({ file: context.file, line: context.line, reason });
      return;
    }
  }
  const invocation = `vp run ${argv.join(' ')}`;
  for (const violation of violations) {
    report.violations.push({ ...violation, file: context.file, line: context.line, invocation });
  }
}

/** Scan one file's text. YAML gets the AST walk; everything else is linewise. */
export function scanFileText(
  file: string,
  text: string,
  facts: SelectorFacts,
  report: ScanReport,
): void {
  report.filesScanned += 1;
  if (/\.ya?ml$/.test(file)) {
    const runs = yamlRuns(text);
    if (runs.length === 0) {
      // Fail closed on unreadable YAML rather than on invocations the AST walk
      // could not see: a workflow that does not parse is actionlint's finding,
      // but this check must still not miss a `vp run` inside it.
      collectFromLines(text, { file, markerScope: text }, facts, report);
      return;
    }
    for (const run of runs) {
      collectFromLines(
        run.command,
        { file, markerScope: run.command, lineOffset: run.line - 1 },
        facts,
        report,
      );
    }
    return;
  }
  collectFromLines(text, { file, markerScope: text }, facts, report);
}

/** Every file under `rootDir/.github`, recursively. */
function githubFiles(rootDir: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) out.push(path);
    }
  };
  walk(join(rootDir, '.github'));
  return out.sort();
}

/**
 * The gate surfaces a hand-written `vp run` can live in: the CI tree, the
 * local hooks (`.githooks/pre-push` dispatches a release task the same way CI
 * does), and `package.json` scripts (covered through the workspace scan).
 * Test files and docs are deliberately not scanned: a file that *quotes* a
 * command as prose or as a fixture is not a dispatch, and flagging prose would
 * make the check lie about what it proves.
 */
function gateSurfaceFiles(rootDir: string): string[] {
  const files = githubFiles(rootDir);
  let hooks: string[];
  try {
    hooks = readdirSync(join(rootDir, '.githooks'), { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(rootDir, '.githooks', entry.name));
  } catch {
    hooks = [];
  }
  return [...files, ...hooks].sort();
}

export async function scanRepository(repoRoot: string): Promise<ScanReport> {
  const report: ScanReport = {
    violations: [],
    protectedCount: 0,
    exemptions: [],
    qualifiedCount: 0,
    filesScanned: 0,
  };
  const workspaces = await readWorkspaces(repoRoot);
  const facts: SelectorFacts = { packages: new Map() };
  for (const workspace of workspaces) {
    if (workspace.name === undefined) continue;
    facts.packages.set(workspace.name, new Set(Object.keys(workspace.tasks)));
  }
  // The scripts are read from the canonical workspace discovery (the same
  // source the selector facts come from), so a manifest that is a workspace
  // member cannot be audited against a different package inventory.
  for (const workspace of workspaces) {
    const shown = relative(repoRoot, join(workspace.dir, 'package.json'));
    report.filesScanned += 1;
    for (const command of Object.values(workspace.tasks)) {
      if (!mentionsVpRun(command)) continue;
      // The exemption marker may live anywhere in the script value, which is
      // the JSON analogue of "the same YAML step".
      collectFromLines(command, { file: shown, markerScope: command }, facts, report);
    }
  }
  // The ROOT manifest is a hand-written `vp run` surface too (its `prepare`
  // and `pages:build` scripts), and it is not a workspace member, so the loop
  // above cannot see it. A guard that reports clean over an unexamined site is
  // worse than no guard. Skipped when the root is itself a member: the loop
  // above already read that manifest.
  const rootManifest = join(repoRoot, 'package.json');
  if (!workspaces.some((workspace) => resolve(workspace.dir) === resolve(repoRoot))) {
    const parsed = JSON.parse(readFileSync(rootManifest, 'utf8')) as {
      scripts?: Record<string, string>;
    };
    report.filesScanned += 1;
    for (const command of Object.values(parsed.scripts ?? {})) {
      if (!mentionsVpRun(command)) continue;
      collectFromLines(command, { file: 'package.json', markerScope: command }, facts, report);
    }
  }
  for (const file of gateSurfaceFiles(repoRoot)) {
    // One read, no check-then-use (#4237): a `statSync(file).isFile()` probe
    // here is a TOCTOU window — the path can be swapped between the check and
    // the read. A directory (or any unreadable path) throws on read and is
    // skipped, which is exactly what the probe's filter did, so the scanned
    // set is unchanged and the read is the only filesystem decision.
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    scanFileText(relative(repoRoot, file), text, facts, report);
  }
  return report;
}

/**
 * check-examples.ts — the examples' release-gate truth (S6-04).
 *
 * Examples install published dependencies or local tarballs outside the workspace.
 * Resolve the quote example's shell placeholder from the same release ledger.
 *
 *   - `examples/README.md` must declare every example `gated` or `manual`.
 *     A `gated` row must name an existing gate consumer; a `manual` row's own
 *     README must say the example is not part of the release gate.
 *   - Every candidate tarball reference must name a retained package at the
 *     CURRENT source version, so a version bump cannot leave a reader with
 *     stale install commands. The canonical six-archive surface — literal
 *     names or the `${candidate}` placeholder — must list all six; the
 *     per-example `$version` / `${version}` walkthroughs may install the
 *     subset of retained packages their app needs.
 *
 * The version expectation derives from `docs/release/release-state.json`
 * (`PACKAGE_VERSION`) and the one tarball-naming helper (`npmTarballName`):
 * this checker carries no second version or naming source.
 *
 * Usage: node tools/repo/check-examples.ts
 * Exit 0 = every example has a declared gate status and every tarball name is
 * current; 1 = at least one violation, printed with its file.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { emitSummary } from './checker-io.ts';
import { PACKAGE_VERSION, RETAINED_PACKAGE_NAMES } from '../lib/release-roster.ts';
import { npmTarballName } from '../lib/package-graph.ts';
import { isMainModule } from '../lib/is-main-module.ts';

const EXAMPLES_DIR = 'examples';
export const EXAMPLES_README = 'examples/README.md';
const MANUAL_GATE_NOTICE = 'not part of the release gate';
const GATE_STATUSES = ['gated', 'manual'] as const;

type ExampleGateStatus = (typeof GATE_STATUSES)[number];

/** One row of the `examples/README.md` status table. */
interface ExampleGateRow {
  /** Directory name under `examples/`, e.g. `quote`. */
  example: string;
  status: ExampleGateStatus;
  /** Free-form evidence; a gated row must name at least one existing path. */
  evidence: string;
}

interface ExamplesReport {
  rows: ExampleGateRow[];
  violations: string[];
}

/** The candidate tarball names the current source version packs. */
export function expectedCandidateTarballs(): string[] {
  return RETAINED_PACKAGE_NAMES.map((name) =>
    npmTarballName({ name, version: PACKAGE_VERSION }),
  ).sort();
}

const TARBALL_RE = /openelement-[a-z]+-[0-9][0-9A-Za-z.-]*\.tgz/gu;
/** Placeholders the examples use for the current source version. */
const VERSION_PLACEHOLDER_RE = /\$\{candidate\}|\$\{version\}|\$version\b/gu;
/** The shell-variable spelling used by per-example subset installs. */
const SHELL_VERSION_RE = /\$\{version\}|\$version\b/u;

/** Text surfaces an example may document install commands in. */
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  '.md',
  '.mdx',
  '.txt',
  '.json',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.tsx',
  '.yml',
  '.yaml',
  '.html',
  '.css',
]);

/** Split one markdown table line into trimmed cells (no escaped pipes used). */
function tableCells(line: string): string[] {
  return line
    .replace(/^\|/u, '')
    .replace(/\|$/u, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isSeparatorRow(cells: readonly string[]): boolean {
  return cells.every((cell) => /^:?-{3,}:?$/u.test(cell));
}

/**
 * Parse the `| Example | Release gate | Evidence |` table. Rows outside that
 * shape are ignored, so prose may live around the table; a table that parses to
 * nothing is the caller's vacuous-input failure.
 */
export function parseExamplesGateTable(markdown: string): ExampleGateRow[] {
  const rows: ExampleGateRow[] = [];
  for (const line of markdown.split('\n')) {
    if (!line.startsWith('|')) continue;
    const cells = tableCells(line);
    if (cells.length !== 3 || isSeparatorRow(cells)) continue;
    const exampleMatch = /^`([^`]+)`$/u.exec(cells[0]!);
    if (exampleMatch === null) continue;
    const status = cells[1]!.toLowerCase();
    if (!(GATE_STATUSES as readonly string[]).includes(status)) continue;
    rows.push({
      example: exampleMatch[1]!,
      status: status as ExampleGateStatus,
      evidence: cells[2]!,
    });
  }
  return rows;
}

async function exists(path: string): Promise<boolean> {
  try {
    await readFile(path);
    return true;
  } catch {
    try {
      await readdir(path);
      return true;
    } catch {
      return false;
    }
  }
}

/** Repo-relative paths named in backticks inside one evidence cell. */
function evidencePaths(evidence: string): string[] {
  return [...evidence.matchAll(/`([^`]+)`/gu)]
    .map((match) => match[1]!)
    .filter((token) => token.includes('/') || /\.(?:ts|tsx|js|mjs|json|md)$/u.test(token));
}

/** An app can sit beside a separate author project in the example. */
async function listExamples(root: string): Promise<string[]> {
  const entries = await readdir(join(root, EXAMPLES_DIR), { withFileTypes: true });
  const examples: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const dir = join(root, EXAMPLES_DIR, entry.name);
    if (
      (await exists(join(dir, 'package.json'))) ||
      (await exists(join(dir, 'app', 'package.json')))
    ) {
      examples.push(entry.name);
    }
  }
  return examples;
}

async function walkTextFiles(dir: string, out: string[] = []): Promise<string[]> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) {
        continue;
      }
      await walkTextFiles(path, out);
      continue;
    }
    const extension = entry.name.includes('.') ? entry.name.slice(entry.name.lastIndexOf('.')) : '';
    if (TEXT_EXTENSIONS.has(extension)) out.push(path);
  }
  return out;
}

/**
 * Check the declared gate status and the candidate tarball references.
 * Pure read-only: it never installs, builds or writes anything.
 */
export async function checkExamples(root: string): Promise<ExamplesReport> {
  const violations: string[] = [];
  const examples = await listExamples(root);
  if (examples.length === 0) violations.push(`${EXAMPLES_DIR}: no example directory found`);

  let readme: string;
  try {
    readme = await readFile(join(root, EXAMPLES_README), 'utf8');
  } catch {
    readme = '';
    violations.push(
      `${EXAMPLES_README}: missing or unreadable; examples gate status is undeclared`,
    );
  }
  const rows = parseExamplesGateTable(readme);
  const declared = new Set<string>();
  for (const row of rows) {
    if (declared.has(row.example)) {
      violations.push(`${EXAMPLES_README}: duplicate gate-status row for '${row.example}'`);
      continue;
    }
    declared.add(row.example);
    if (!examples.includes(row.example)) {
      violations.push(`${EXAMPLES_README}: gate-status row names no example '${row.example}'`);
      continue;
    }
    if (row.status === 'gated') {
      const consumers = evidencePaths(row.evidence);
      let found = false;
      for (const consumer of consumers) {
        if (await exists(join(root, consumer))) found = true;
      }
      if (!found) {
        violations.push(
          `${EXAMPLES_README}: '${row.example}' is declared gated but its evidence names no ` +
            'existing gate consumer path',
        );
      }
    } else {
      const readmePath = `${EXAMPLES_DIR}/${row.example}/README.md`;
      let exampleReadme: string;
      try {
        exampleReadme = await readFile(join(root, readmePath), 'utf8');
      } catch {
        exampleReadme = '';
      }
      if (!exampleReadme.toLowerCase().includes(MANUAL_GATE_NOTICE)) {
        violations.push(
          `${readmePath}: a manual example must state it is '${MANUAL_GATE_NOTICE}' so a ` +
            'reader does not assume the checkout build proves it',
        );
      }
    }
  }
  for (const example of examples) {
    if (!declared.has(example)) {
      violations.push(
        `${EXAMPLES_README}: no gate-status row for '${example}'; declare it gated or manual`,
      );
    }
  }

  const expected = new Set(expectedCandidateTarballs());
  for (const file of await walkTextFiles(join(root, EXAMPLES_DIR))) {
    const content = await readFile(file, 'utf8');
    const install = content.replaceAll(VERSION_PLACEHOLDER_RE, PACKAGE_VERSION);
    const referenced = new Set(install.match(TARBALL_RE) ?? []);
    if (referenced.size === 0) continue;
    const relativePath = join(EXAMPLES_DIR, file.slice(join(root, EXAMPLES_DIR).length + 1));
    const stale = [...referenced].filter((name) => !expected.has(name)).sort();
    if (stale.length > 0) {
      violations.push(
        `${relativePath}: candidate tarball name(s) do not match the source version ` +
          `${PACKAGE_VERSION}: ${stale.join(', ')}`,
      );
    }
    // The canonical six-archive install and literal versioned lists must name
    // every retained package. A `$version` walkthrough documents only the
    // archives that example installs; every name it does reference is still
    // checked against the current roster above.
    const requiresFullSet = !SHELL_VERSION_RE.test(content) || content.includes('${candidate}');
    const missing = requiresFullSet
      ? [...expected].filter((name) => !referenced.has(name)).sort()
      : [];
    if (missing.length > 0) {
      violations.push(
        `${relativePath}: candidate install set is incomplete for ${PACKAGE_VERSION}: ` +
          `missing ${missing.join(', ')}`,
      );
    }
  }

  return { rows, violations };
}

if (isMainModule(import.meta)) {
  const report = await checkExamples(fileURLToPath(new URL('../../', import.meta.url)));
  if (report.violations.length > 0) {
    console.error('Examples gate-status check failed:');
    for (const violation of report.violations) console.error(`- ${violation}`);
    process.exit(1);
  }
  const gated = report.rows.filter((row) => row.status === 'gated').length;
  const manual = report.rows.length - gated;
  emitSummary(
    `examples:check: ${report.rows.length} example(s) declared (${gated} gated, ${manual} manual); ` +
      `candidate tarball names match ${PACKAGE_VERSION}.`,
  );
}

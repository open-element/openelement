import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { emitSummary, reportPathArg } from './checker-io.ts';
import { spawnCommand } from '../lib/node-command.ts';

/** Shared by the file-size checker and its Markdown report. */
const THRESHOLDS: Readonly<Record<FileCategory, number>> = {
  source: 600,
  test: 1000,
};

type FileCategory = 'source' | 'test';

/** Code extensions the source/test ceilings apply to. */
const CODE_EXTENSION = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/** The two shared test-naming spellings: vitest files and the browser suite. */
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

const GENERATED = {
  'www/app/data/_generated-': 'Site data emitted by www generate tasks',
  'packages/element/__wtr__/generated/': 'Compiled browser conformance fixtures',
} as const;

const generatedPrefixes = Object.keys(GENERATED);

export function countLines(text: string): number {
  if (text.length === 0) return 0;
  let newlines = 0;
  for (let index = 0; index < text.length; index++) {
    if (text.charCodeAt(index) === 10) newlines++;
  }
  return text.endsWith('\n') ? newlines : newlines + 1;
}

function isTestPath(path: string): boolean {
  if (TEST_FILE.test(path)) return true;
  const segments = path.split('/');
  return segments[0] === 'tests' || segments.includes('__tests__');
}

function isSourcePath(path: string): boolean {
  if (/^packages\/[^/]+\/src\//.test(path)) return true;
  return (
    path.startsWith('oros/') ||
    path.startsWith('apps/') ||
    path.startsWith('tools/') ||
    path.startsWith('www/tools/')
  );
}

/** Check test paths before source roots so tests under tools/ use the test ceiling. */
export function classifyPath(path: string): FileCategory | undefined {
  if (generatedPrefixes.some((prefix) => path.startsWith(prefix))) return undefined;
  if (!CODE_EXTENSION.test(path)) return undefined;
  if (isTestPath(path)) return 'test';
  if (isSourcePath(path)) return 'source';
  return undefined;
}

export interface ScannedFile {
  path: string;
  lines: number;
  category: FileCategory;
}

export function evaluateFileSizes(files: readonly ScannedFile[]): string[] {
  if (files.length === 0) return ['FAIL file-size/vacuous: the scan selected no files'];
  const violations: string[] = [];
  for (const { lines, category, path } of files) {
    const ceiling = THRESHOLDS[category];
    if (lines > ceiling) {
      violations.push(
        `FAIL file-size/over-threshold: ${path}: ${lines} lines exceed the ${category} ceiling (${ceiling})`,
      );
    }
  }
  return violations;
}

export async function discoverSourcePaths(repoRoot: string): Promise<string[]> {
  const result = await spawnCommand('git', {
    args: ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    cwd: repoRoot,
    stdout: 'piped',
    stderr: 'piped',
  });
  if (!result.success) {
    throw new Error(
      `file-size: git ls-files failed (${new TextDecoder().decode(result.stderr).trim() || result.code}) — ` +
        'the tree cannot be enumerated; failing closed',
    );
  }
  return new TextDecoder()
    .decode(result.stdout)
    .split('\0')
    .filter((path) => path !== '');
}

/** Read, classify and count every scanned file of the worktree. */
export async function discoverScannedFiles(repoRoot: string): Promise<ScannedFile[]> {
  const paths = (await discoverSourcePaths(repoRoot)).sort();
  const files: ScannedFile[] = [];
  for (const path of paths) {
    const category = classifyPath(path);
    if (category === undefined) continue;
    files.push({
      path,
      lines: countLines(await readFile(join(repoRoot, path), 'utf8')),
      category,
    });
  }
  return files;
}

export function renderReport(files: readonly ScannedFile[], violations: readonly string[]): string {
  const lines = [
    '# File-size report',
    '',
    'Policy: `docs/architecture/file-size-policy.md`.',
    `Ceilings: source ${THRESHOLDS.source}, test ${THRESHOLDS.test}.`,
    `Scanned ${files.length} file(s), ${violations.length} violation(s).`,
    ...violations.map((message) => '- ' + message),
    '',
    '## Largest files',
    '',
    '| lines | ceiling | path |',
    '| --- | --- | --- |',
  ];
  for (const file of [...files].sort((a, b) => b.lines - a.lines).slice(0, 40)) {
    lines.push(`| ${file.lines} | ${THRESHOLDS[file.category]} | \`${file.path}\` |`);
  }
  lines.push('', '## Generated exclusions', '');
  for (const [prefix, reason] of Object.entries(GENERATED)) {
    lines.push(`- \`${prefix}\` — ${reason}`);
  }
  return lines.join('\n') + '\n';
}

async function main(): Promise<void> {
  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  let reportPath: string | undefined;
  try {
    reportPath = reportPathArg(process.argv.slice(2));
  } catch (error) {
    console.error(`file-size: ${(error as Error).message}`);
    process.exit(2);
  }
  let files: ScannedFile[];
  try {
    files = await discoverScannedFiles(repoRoot);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  const violations = evaluateFileSizes(files);
  if (reportPath !== undefined) {
    try {
      await mkdir(dirname(reportPath), { recursive: true });
      await writeFile(reportPath, renderReport(files, violations), 'utf8');
    } catch (error) {
      console.error(
        `file-size: could not write the report to ${reportPath}: ${(error as Error).message}`,
      );
      process.exit(1);
    }
  }
  if (violations.length > 0) {
    for (const message of violations) console.error(message);
    process.exit(1);
  }
  emitSummary(`file-size: ${files.length} file(s) scanned, 0 above the source/test ceilings.`);
}

if (import.meta.main) await main();

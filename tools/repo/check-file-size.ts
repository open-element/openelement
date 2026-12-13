import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { emitSummary, reportPathArg } from './checker-io.ts';
import {
  GENERATED,
  THRESHOLDS,
  classifyPath,
  countLines,
  type FileCategory,
} from './file-size-policy.ts';
import { spawnCommand } from './node-command.ts';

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
    `Ceilings: source ${THRESHOLDS.source}, test ${THRESHOLDS.test}, docs ${THRESHOLDS.docs}.`,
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
  emitSummary(`file-size: ${files.length} file(s) scanned, 0 above the source/test/docs ceilings.`);
}

if (import.meta.main) await main();

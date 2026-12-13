import { countLines } from './file-size-policy.ts';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { emitSummary } from './checker-io.ts';
import { fileURLToPath } from 'node:url';
import {
  backtickedTokens,
  gitTrackedPaths,
  isTrackedPath,
  splitTableCells,
} from './check-seams-evidence.ts';

export const SHIM_INVENTORY_PATH = 'docs/architecture/shim-inventory.md';
const HEADER = ['#', '职责与原因', '位置', '所有者', '退役条件', '处置'];
const DISPOSITIONS = new Set(['现在删', '条件到即删', '保留为平台边缘']);
const REMOVED = [
  'packages/router/src/vite/internal/island-css.ts',
  'packages/router/src/lit-ssr.ts',
  'packages/router/src/lit.ts',
  'packages/element/src/internal/compiled/facade-host.ts',
  'packages/element/src/internal/compiled/runtime/error-boundary.ts',
  'packages/element/src/internal/compiled/stream-state.ts',
  'packages/element/src/open-element-implementation.ts',
  'packages/element/src/base.ts',
  'packages/router/src/vite/internal/compiled-artifact-style-requests.ts',
  'packages/ui/src/register.ts',
  'packages/router/src/navigation/pushstate-fallback.ts',
];

export function checkShimsMarkdown(
  markdown: string,
  root: string,
  tracked: ReadonlySet<string> | undefined = gitTrackedPaths(root),
) {
  const violations: string[] = [];
  const ids = new Set<string>();
  let citationCount = 0;
  if (!tracked) violations.push('tracking-unavailable: cannot read git ls-files');
  for (const path of REMOVED) {
    if (existsSync(join(root, path)) || tracked?.has(path))
      violations.push('deleted-location-present: ' + path);
  }
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trimStart().startsWith('|'));
  const header = splitTableCells(lines[start] ?? '');
  const separator = splitTableCells(lines[start + 1] ?? '');
  if (
    start < 0 ||
    header.length !== HEADER.length ||
    HEADER.some((name, i) => name !== header[i]) ||
    separator.length !== HEADER.length ||
    !separator.every((cell) => /^:?-{3,}:?$/.test(cell))
  )
    violations.push('invalid-header: ' + HEADER.join(' | '));

  function checkPath(token: string, line: number) {
    const match = /^([^:\s]+)(?::(\d+)(?:-(\d+))?)?$/.exec(token);
    if (
      !match ||
      !match[1]!.includes('/') ||
      match[1]!.startsWith('/') ||
      match[1]!.split('/').includes('..')
    ) {
      violations.push(line + ': invalid-location: ' + token);
      return;
    }
    const path = match[1]!;
    const file = join(root, path);
    let kind: 'dir' | 'file' = 'file';
    try {
      if (match[2] === undefined) {
        if (statSync(file).isDirectory()) kind = 'dir';
      } else {
        citationCount++;
        const first = Number(match[2]);
        const last = Number(match[3] ?? match[2]);
        const total = countLines(readFileSync(file, 'utf8'));
        if (first < 1 || last < first || last > total) {
          violations.push(line + ': citation-out-of-range: ' + token);
        }
      }
    } catch (error) {
      const reason =
        (error as NodeJS.ErrnoException).code === 'EISDIR'
          ? 'citation-out-of-range'
          : 'location-missing';
      violations.push(line + ': ' + reason + ': ' + token);
      return;
    }
    if (tracked && !isTrackedPath(tracked, path, kind)) {
      violations.push(line + ': location-not-tracked: ' + path);
    }
  }

  for (const [index, text] of lines.entries()) {
    const line = index + 1;
    const row = text.trim();
    let prose = text;
    if (index > start + 1 && row !== '') {
      const cells = splitTableCells(row);
      if (
        !row.startsWith('|') ||
        !row.endsWith('|') ||
        cells.length !== HEADER.length ||
        !/^[1-9]\d*$/.test(cells[0]!)
      ) {
        violations.push(line + ': malformed-row');
        continue;
      }
      const id = cells[0]!;
      if (ids.has(id)) violations.push(line + ': duplicate-number: ' + id);
      ids.add(id);
      cells.forEach((cell, i) => {
        if (!cell) violations.push(line + ': empty-cell: ' + HEADER[i]);
      });
      if (!DISPOSITIONS.has(cells[5]!))
        violations.push(line + ': unknown-disposition: ' + cells[5]);
      const paths = backtickedTokens(cells[2]!);
      if (!paths.length || paths.map((path) => '`' + path + '`').join('、') !== cells[2])
        violations.push(line + ': invalid-location: ' + cells[2]);
      for (const path of paths) checkPath(path, line);
      cells[2] = '';
      prose = cells.join(' ');
    }
    for (const token of backtickedTokens(prose)) {
      if (/:\d+(?:-\d+)?$/.test(token)) checkPath(token, line);
    }
  }
  if (!ids.size) violations.push('vacuous: no shims registered');
  return { rowCount: ids.size, citationCount, violations };
}

export function checkShims(root: string) {
  const path = join(root, SHIM_INVENTORY_PATH);
  let markdown: string;
  try {
    markdown = readFileSync(path, 'utf8');
  } catch {
    return { rowCount: 0, citationCount: 0, violations: ['inventory-missing: ' + path] };
  }
  return checkShimsMarkdown(markdown, root);
}

function main(): void {
  const arg = process.argv.slice(2).find((token) => token.startsWith('--root='));
  const root = resolve(
    arg !== undefined
      ? arg.slice('--root='.length)
      : fileURLToPath(new URL('../..', import.meta.url)),
  );
  const report = checkShims(root);
  if (report.violations.length > 0) {
    console.error(
      `shims:check: ${report.violations.length} violation(s) in ${SHIM_INVENTORY_PATH}:`,
    );
    for (const violation of report.violations) console.error(violation);
    process.exit(1);
  }
  emitSummary(
    `shims:check: ${report.rowCount} owned shim(s), all paths tracked, ${report.citationCount} line citation(s) in range.`,
  );
}

if (import.meta.main) main();

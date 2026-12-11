import { posix, relative, resolve, sep } from 'node:path';

export const COVERAGE_SCOPES = ['packages/*/src', 'tools/lib', 'www/tools/lib'] as const;
export const COVERAGE_INCLUDES = COVERAGE_SCOPES.map((scope) => `${scope}/**/*.{ts,tsx}`);
export const COVERAGE_EXCLUDES = [
  '**/{.mimosa,node_modules,vendor,dist,__tests__,__fixtures__,fixtures}/**',
  '**/.coverage*/**',
  '**/*.{test,spec}.{ts,tsx}',
  '**/*.d.ts',
] as const;
export const COVERAGE_METRICS = ['lines', 'branches', 'functions'] as const;

type Metric = (typeof COVERAGE_METRICS)[number];
type Count = { covered: number; total: number };

export function trackedCoverageFiles(paths: Iterable<string>) {
  const sourcePaths = [...new Set(paths)]
    .filter((path) => !COVERAGE_EXCLUDES.some((pattern) => posix.matchesGlob(path, pattern)))
    .sort();
  const groups = COVERAGE_SCOPES.map((scope, index) => ({
    scope,
    paths: sourcePaths.filter((path) => posix.matchesGlob(path, COVERAGE_INCLUDES[index]!)),
  }));
  for (const { scope, paths } of groups) {
    if (!paths.length) throw new Error(`coverage: no tracked source files in ${scope}`);
  }
  return groups;
}

function readCount(row: unknown, metric: Metric, path: string): Count {
  const value = row && typeof row === 'object' ? (row as Record<string, unknown>)[metric] : null;
  if (value && typeof value === 'object') {
    const { covered, total } = value as Count;
    if (
      Number.isSafeInteger(covered) &&
      Number.isSafeInteger(total) &&
      covered >= 0 &&
      total >= covered
    ) {
      return { covered, total };
    }
  }
  throw new Error(`coverage: invalid native ${metric} counts for ${path}`);
}

/** Sum Vitest's native per-file counts over the tracked source inventory. */
export function summarizeCoverage(
  root: string,
  groups: ReturnType<typeof trackedCoverageFiles>,
  report: unknown,
) {
  if (!report || typeof report !== 'object' || !Object.hasOwn(report, 'total')) {
    throw new Error('coverage: expected the Vitest json-summary report');
  }
  const tracked = new Set(groups.flatMap(({ paths }) => paths));
  const rows = new Map<string, unknown>();
  for (const [filename, row] of Object.entries(report)) {
    if (filename === 'total') continue;
    const path = relative(root, resolve(root, filename)).split(sep).join('/');
    if (!tracked.has(path)) continue;
    if (rows.has(path)) throw new Error(`coverage: duplicate native summary row for ${path}`);
    rows.set(path, row);
  }
  const missing = [...tracked].filter((path) => !rows.has(path));
  if (missing.length) {
    throw new Error(
      `coverage: native summary is missing ${missing.length} tracked source file(s):\n${missing.join('\n')}`,
    );
  }

  return groups.map(({ scope, paths }) => {
    const counts: Record<Metric, Count> = {
      lines: { covered: 0, total: 0 },
      branches: { covered: 0, total: 0 },
      functions: { covered: 0, total: 0 },
    };
    const noCoveredLines: string[] = [];
    for (const path of paths) {
      for (const metric of COVERAGE_METRICS) {
        const { covered, total } = readCount(rows.get(path), metric, path);
        counts[metric].covered += covered;
        counts[metric].total += total;
        if (metric === 'lines' && total > 0 && covered === 0) noCoveredLines.push(path);
      }
    }
    if (!counts.lines.total) throw new Error(`coverage: no executable lines in ${scope}`);
    return { scope, fileCount: paths.length, counts, noCoveredLines };
  });
}

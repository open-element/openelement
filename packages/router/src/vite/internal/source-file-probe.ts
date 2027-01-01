import { lstatSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const PROBE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.mts'] as const;

/** Candidate source-file spellings for one base path. */
export function relativeSourceCandidates(base: string): string[] {
  return [
    base,
    ...PROBE_EXTENSIONS.map((extension) => `${base}${extension}`),
    ...PROBE_EXTENSIONS.map((extension) => `${base}/index${extension}`),
  ];
}

function isExistingFile(candidate: string): boolean {
  try {
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

/** Probe one relative base path for an existing authored source file. */
export function probeRelativeSourceFile(
  base: string,
  isFile: (candidate: string) => boolean = isExistingFile,
): string | undefined {
  for (const candidate of relativeSourceCandidates(base)) {
    if (isFile(candidate)) return candidate;
  }
  return undefined;
}

export interface SourceWalkOptions {
  readonly ignoredDirectories?: ReadonlySet<string>;
  readonly ignoreHiddenEntries?: boolean;
  readonly include: (entryName: string, fullPath: string) => boolean;
  readonly maxDepth?: number;
  readonly skipSymlinks?: boolean;
}

/** Walk a source tree with shared ignore/depth/symlink semantics. */
export function walkSourceFiles(root: string, options: SourceWalkOptions): string[] {
  const files: string[] = [];
  const maxDepth = options.maxDepth ?? Number.POSITIVE_INFINITY;
  const ignoredDirectories = options.ignoredDirectories ?? new Set<string>();
  const stack: Array<{ directory: string; depth: number }> = [{ directory: root, depth: 0 }];
  while (stack.length > 0) {
    const { directory, depth } = stack.pop()!;
    if (depth > maxDepth) continue;
    let entries: string[];
    try {
      entries = readdirSync(directory);
    } catch {
      continue;
    }
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index]!;
      if (options.ignoreHiddenEntries === true && entry.startsWith('.')) continue;
      if (ignoredDirectories.has(entry)) continue;
      const fullPath = join(directory, entry);
      let stats;
      try {
        stats = options.skipSymlinks === true ? lstatSync(fullPath) : statSync(fullPath);
      } catch {
        continue;
      }
      if (stats.isSymbolicLink()) continue;
      if (stats.isDirectory()) {
        stack.push({ directory: fullPath, depth: depth + 1 });
        continue;
      }
      if (stats.isFile() && options.include(entry, fullPath)) files.push(fullPath);
    }
  }
  return files;
}

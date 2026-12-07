/**
 * Publish-scope walking, non-ignored git file listing, and dist-to-src package
 * tree assembly for packed npm tarballs.
 */
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { formatJson } from '@openelement/element/build-utils';
import type { PackageInfo } from './package-graph.ts';
import { runWithOutput } from './process.ts';

/**
 * Package-relative payload candidates: tracked files plus
 * untracked-but-not-gitignored ones, so gitignored scratch never ships.
 */
export async function notIgnoredFiles(dir: string): Promise<Set<string>> {
  const result = await runWithOutput('git', ['-C', dir, 'ls-files', '-co', '--exclude-standard']);
  if (!result.success) {
    throw new Error(`[vp-pack] git ls-files failed in ${dir}:\n${result.stderr}`);
  }
  return new Set(
    result.stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== ''),
  );
}

// npm-files publish glob -> anchored RegExp for package-relative paths.
// Supports the dialect the workspace manifests use: `**/`, trailing `**`,
// single `*`, `?`, and bare names (exact file or directory prefix).
export function publishGlobToRegExp(pattern: string): RegExp {
  let source = '';
  for (let index = 0; index < pattern.length; index++) {
    if (pattern.startsWith('**/', index)) {
      source += '(?:[^/]+/)*';
      index += 2;
      continue;
    }
    if (pattern.startsWith('**', index)) {
      source += '.*';
      index++;
      continue;
    }
    const char = pattern[index]!;
    if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else if (/[A-Za-z0-9_/]/.test(char)) source += char;
    else source += '\\' + char;
  }
  if (!/[*?]/.test(pattern)) {
    source += '(?:/.*)?';
  }
  return new RegExp('^' + source + '$');
}

function publishScopePredicate(
  include: readonly string[],
  exclude: readonly string[],
): (relative: string) => boolean {
  const includeMatchers = (include.length > 0 ? include : ['**']).map(publishGlobToRegExp);
  const excludeMatchers = exclude.map(publishGlobToRegExp);
  return (relative: string) =>
    includeMatchers.some((matcher) => matcher.test(relative)) &&
    !excludeMatchers.some((matcher) => matcher.test(relative));
}

/** Root workspace/package config files that never copy verbatim as payload. */
const NON_PAYLOAD_ROOT_FILES = new Set(['package.json', 'vite.config.ts', 'tsconfig.json']);

/** Walk helper: package-relative paths of every file under a directory root. */
function walkFiles(root: string, prefix = ''): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!prefix && (entry.name === 'node_modules' || entry.name === 'dist')) continue;
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      found.push(...walkFiles(`${root}/${entry.name}`, relative));
    } else if (entry.isFile()) {
      found.push(relative);
    }
  }
  return found;
}

function copyFile(from: string, to: string): void {
  const parent = to.slice(0, Math.max(to.lastIndexOf('/'), 0));
  mkdirSync(parent, { recursive: true });
  copyFileSync(from, to);
}

export interface AssembleVpPackageTreeOptions {
  pkg: PackageInfo;
  /** The source package directory (non-module payload files copy from here). */
  sourceDir: string;
  /** The emitted unbundled `.js` + `.d.ts` directory. */
  distDir: string;
  /** Empty output directory that becomes the `package/` tree. */
  outDir: string;
  /** The synthesized raw manifest (written as `package.json`). */
  manifest: Record<string, unknown>;
  /** Not-gitignored package-relative paths (from `notIgnoredFiles`). */
  notIgnored: ReadonlySet<string>;
  publishInclude: readonly string[];
  publishExclude: readonly string[];
}

/**
 * Build the raw package tree from the emitted unbundled dist:
 *   1. every `dist/<path>` module lands at `src/<path>` (unbundle mirrors the
 *      source layout below `src/`);
 *   2. every publish-scoped non-module file (README, LICENSE, templates,
 *      assets) is copied verbatim from `sourceDir`;
 *   3. every publish-scoped source module must have a `.js` or `.d.ts` in the
 *      dist — a module the pack module graph cannot reach at all is a
 *      regression and fails closed instead of silently shrinking the payload;
 *   4. the synthesized manifest becomes `package/package.json`.
 */
export function assembleVpPackageTree(options: AssembleVpPackageTreeOptions): void {
  const { pkg, sourceDir, distDir, outDir, manifest, notIgnored, publishInclude, publishExclude } =
    options;

  // 1. dist -> src.
  const distStems = new Set<string>();
  for (const relative of walkFiles(distDir)) {
    copyFile(`${distDir}/${relative}`, `${outDir}/src/${relative}`);
    distStems.add(`src/${relative.replace(/\.(?:js|d\.ts)$/, '')}`);
  }

  // 2+3. publish-scoped payload files from the source package directory.
  const inScope = publishScopePredicate(publishInclude, publishExclude);
  for (const relative of walkFiles(sourceDir)) {
    if (relative.startsWith('dist/') || relative.startsWith('node_modules/')) continue;
    if (relative.endsWith('.tgz')) continue;
    if (NON_PAYLOAD_ROOT_FILES.has(relative)) continue;
    if (!notIgnored.has(relative)) continue;
    if (!inScope(relative)) continue;
    if (relative.endsWith('.d.ts')) {
      // Ambient declarations (#1558's ./css-modules pattern) are payload, not
      // graph modules: nothing imports them (consumers load them through
      // tsconfig `types`), so the dist graph can never carry a stem for one
      // and the reachability guard below must not apply. They ship verbatim.
      copyFile(`${sourceDir}/${relative}`, `${outDir}/${relative}`);
      continue;
    }
    if (/\.(?:ts|tsx)$/.test(relative)) {
      const stem = relative.replace(/\.(?:ts|tsx)$/, '');
      if (!distStems.has(stem)) {
        throw new Error(
          `[vp-pack] ${pkg.name}: publish-scoped source module '${relative}' has no packed ` +
            '.js or .d.ts — the pack module graph cannot reach it (failing closed)',
        );
      }
      continue; // modules ship from dist
    }
    copyFile(`${sourceDir}/${relative}`, `${outDir}/${relative}`);
  }

  // 4. manifest.
  writeFileSync(`${outDir}/package.json`, formatJson(manifest));
}

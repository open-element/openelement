import {
  ROUTER_BIN_ENTRY,
  ROUTER_CLIENT_RUNTIME_ENTRIES,
  exportsMap,
  isAmbientDeclarationTarget,
  isAssetExportTarget,
  synthesizedPackedManifest,
  vpPackEntries,
} from './vp-pack-entries.ts';
import type { PackageInfo } from './package-graph.ts';
import { isBuiltin } from 'node:module';
import { realpathSync, copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { resolveModuleURL } from 'exsolve';
import { runWithOutput } from './node-command.ts';
import { formatJson } from '@openelement/element/build-utils';

/**
 * Publish-scope walking, non-ignored git file listing, and dist-to-src package
 * tree assembly for packed npm tarballs.
 */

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

interface AssembleVpPackageTreeOptions {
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

/**
 * In-process npm payload packer (P5 staging-sandbox retirement).
 *
 * Uses the workspace's pinned `vite-plus` (`vite/pack` / `tsdown` + Rolldown +
 * Oxc native `isolatedDeclarations` `.d.ts` generator) directly in-process in
 * Node — zero ephemeral `npm install` sandbox, zero copied staging workspaces,
 * zero CLI child processes, and zero ANSI log-scraping.
 *
 * External resolution is enforced fail-closed by a Rolldown `resolveId` guard
 * plugin (`openelement:fail-closed-externals`):
 *   - relative, absolute, `#`-subpath, and virtual ids resolve inside the
 *     package source tree;
 *   - Node built-ins (`node:*` / `isBuiltin`) and bare specifiers whose package
 *     base is declared in the published `dependencies`, `peerDependencies`, or
 *     the package's own self-name stay external;
 *   - any other bare specifier (even if installed in the monorepo's root
 *     `node_modules`, e.g. `vitest`) throws immediately, naming the specifier
 *     and importing module.
 */

export {
  ROUTER_BIN_ENTRY,
  ROUTER_CLIENT_RUNTIME_ENTRIES,
  exportsMap,
  isAmbientDeclarationTarget,
  isAssetExportTarget,
  synthesizedPackedManifest,
  vpPackEntries,
};

interface TsdownLogger {
  level: string;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  warnOnce: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  success: (...args: unknown[]) => void;
}

export function createPromiseCache<T>(load: () => Promise<T>): () => Promise<T> {
  let cached: Promise<T> | undefined;
  return () => {
    if (cached === undefined) {
      cached = load().catch((error: unknown) => {
        // Clear BEFORE re-throwing: an async caller that handles the rejection
        // and calls again must see a fresh attempt.
        cached = undefined;
        throw error;
      });
    }
    return cached;
  };
}

type TsdownBuild = (options: Record<string, unknown>) => Promise<unknown>;

/**
 * The one process-wide load of the pinned `vite/pack` build function. The
 * cache primitive drops a REJECTED attempt (S4-11): a transient import error
 * fails the current pack but does not brick every later pack in the process.
 */
const loadTsdownBuild = createPromiseCache<TsdownBuild>(() => {
  const entry = resolveModuleURL('vite/pack', {
    from: import.meta.resolve('vite-plus/package.json'),
    cache: false,
  });
  return import(entry).then((mod: { build: TsdownBuild }) => mod.build);
});

/** Extract `<scope>/<pkg>` or `<pkg>` from a bare module specifier. */
export function barePackageName(specifier: string): string {
  return specifier.startsWith('@')
    ? specifier.split('/').slice(0, 2).join('/')
    : (specifier.split('/')[0] ?? specifier);
}

interface BuildVpPackageDistOptions {
  readonly pkg: PackageInfo;
  readonly outDir: string;
  /** Published runtime dependencies derived for `pkg`. */
  readonly dependencies?: Readonly<Record<string, string>>;
  /** Declared peerDependencies from `pkg`'s source `package.json`. */
  readonly peerDependencies?: Readonly<Record<string, string>>;
  /** Optional entry override (defaults to `vpPackEntries(pkg)`). */
  readonly entries?: readonly string[];
}

interface VpPackBuildResult {
  readonly externalImports: ReadonlySet<string>;
}

/**
 * Compile one workspace package's TypeScript modules and Oxc `.d.ts`
 * declarations in-process into `outDir`, failing closed on warnings, errors,
 * or undeclared external imports.
 */
export async function buildVpPackageDist(
  options: BuildVpPackageDistOptions,
): Promise<VpPackBuildResult> {
  const { pkg, outDir, dependencies = {}, peerDependencies = {} } = options;
  const entries = options.entries ? [...options.entries] : vpPackEntries(pkg);
  const build = await loadTsdownBuild();

  const allowedBases = new Set<string>([
    pkg.name,
    ...Object.keys(dependencies),
    ...Object.keys(peerDependencies),
  ]);
  const externalImports = new Set<string>();
  const unexpectedWarnings: string[] = [];
  const errors: string[] = [];

  const formatLogArgs = (args: readonly unknown[]): string =>
    args
      .map((item) => (typeof item === 'string' ? item : String(item)))
      .join(' ')
      .trim();

  const customLogger: TsdownLogger = {
    level: 'warn',
    info: () => undefined,
    success: () => undefined,
    warn: (...args) => {
      const msg = formatLogArgs(args);
      if (msg) unexpectedWarnings.push(msg);
    },
    warnOnce: (...args) => {
      const msg = formatLogArgs(args);
      if (msg) unexpectedWarnings.push(msg);
    },
    error: (...args) => {
      const msg = formatLogArgs(args);
      if (msg) errors.push(msg);
    },
  };

  const realCwd = realpathSync(pkg.dir);

  await build({
    cwd: realCwd,
    config: false,
    outDir,
    clean: false,
    logLevel: 'warn',
    customLogger,
    entry: entries,
    dts: { generator: 'oxc' },
    treeshake: false,
    unbundle: true,
    fixedExtension: false,
    deps: {
      neverBundle: [/\.json$/, /\.css$/],
      onlyBundle: false,
    },
    plugins: [
      {
        name: 'openelement:fail-closed-externals',
        resolveId(source: string, importer?: string) {
          if (!importer) return null;
          if (
            source.startsWith('.') ||
            source.startsWith('/') ||
            source.startsWith('\0') ||
            source.startsWith('#')
          ) {
            return null;
          }
          if (
            isBuiltin(source) ||
            allowedBases.has(source) ||
            allowedBases.has(barePackageName(source))
          ) {
            externalImports.add(source);
            return { id: source, external: true };
          }
          throw new Error(
            `[vp-pack] ${pkg.name}: could not allow undeclared external specifier '${source}' ` +
              `imported from '${importer}' (not in published dependencies, peerDependencies, or node:* builtins)`,
          );
        },
      },
    ],
  });

  if (errors.length > 0) {
    throw new Error(`[vp-pack] ${pkg.name}: pack errors (failing closed):\n${errors.join('\n')}`);
  }
  if (unexpectedWarnings.length > 0) {
    throw new Error(
      `[vp-pack] ${pkg.name}: unexpected pack warnings (failing closed):\n${unexpectedWarnings.join('\n')}`,
    );
  }

  return { externalImports };
}

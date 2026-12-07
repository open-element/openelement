/**
 * The staged workspace tree: publish-scope walking, dist-to-src tree assembly and the per-package staging file copy that gives vp pack its temp workspace.
 */
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import ts from 'typescript';
import { formatJson } from '@openelement/element/build-utils';
import type { PackageInfo } from './package-graph.ts';
import type { StagingLock } from './vp-pack-manifests.ts';
import {
  publishGlobToRegExp,
  rootStagingPackageJsonFor,
  stagingPackageJsonFor,
} from './vp-pack-manifests.ts';
import { vpPackConfigFile, vpPackEntries } from './vp-pack-entries.ts';

/** Files the staged pack directory must contribute to the payload tree. */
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

/** Files synthesized by the staging itself — never payload. */
const STAGING_SYNTHESIZED = new Set(['package.json', 'vite.config.ts', 'tsconfig.json']);

/** Walk helper: package-relative paths of every file under a directory root. */
function walkFiles(root: string, prefix = ''): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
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
  /** The staged pack directory (sources + `dist/`). */
  stagedPackDir: string;
  distDir: string;
  /** Empty output directory that becomes the `package/` tree. */
  outDir: string;
  /** The synthesized raw manifest (written as package.json). */
  manifest: Record<string, unknown>;
  /** Not-gitignored package-relative paths (from notIgnoredFiles). */
  notIgnored: ReadonlySet<string>;
  publishInclude: readonly string[];
  publishExclude: readonly string[];
}

/**
 * Build the raw package tree from the vp dist:
 *   1. every `dist/<path>` module lands at `src/<path>` (unbundle mirrors the
 *      source layout below src/);
 *   2. every publish-scoped non-module file (README, LICENSE, templates,
 *      assets) is copied verbatim from the staged tree;
 *   3. every publish-scoped source module must have a `.js` or `.d.ts` in the
 *      dist — a module the pack module graph cannot reach at all is a
 *      regression and fails closed instead of silently shrinking the payload;
 *   4. the synthesized manifest becomes package/package.json.
 */
export function assembleVpPackageTree(options: AssembleVpPackageTreeOptions): void {
  const {
    pkg,
    stagedPackDir,
    distDir,
    outDir,
    manifest,
    notIgnored,
    publishInclude,
    publishExclude,
  } = options;

  // 1. dist -> src.
  const distStems = new Set<string>();
  for (const relative of walkFiles(distDir)) {
    copyFile(`${distDir}/${relative}`, `${outDir}/src/${relative}`);
    distStems.add(`src/${relative.replace(/\.(?:js|d\.ts)$/, '')}`);
  }

  // 2+3. publish-scoped payload files from the staged tree.
  const inScope = publishScopePredicate(publishInclude, publishExclude);
  for (const relative of walkFiles(stagedPackDir)) {
    if (relative.startsWith('dist/') || relative.startsWith('node_modules/')) continue;
    if (relative.endsWith('.tgz')) continue;
    if (STAGING_SYNTHESIZED.has(relative)) continue;
    if (!notIgnored.has(relative)) continue;
    if (!inScope(relative)) continue;
    if (relative.endsWith('.d.ts')) {
      // Ambient declarations (#1558's ./css-modules pattern) are payload, not
      // graph modules: nothing imports them (consumers load them through
      // tsconfig `types`), so the dist graph can never carry a stem for one
      // and the reachability guard below must not apply. They ship verbatim.
      copyFile(`${stagedPackDir}/${relative}`, `${outDir}/${relative}`);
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
    copyFile(`${stagedPackDir}/${relative}`, `${outDir}/${relative}`);
  }

  // 4. manifest.
  writeFileSync(`${outDir}/package.json`, formatJson(manifest));
}

export interface VpStagedWorkspace {
  /** The temp workspace root (holds the shared node_modules). */
  stagingRoot: string;
  /** The staged package directory `vp pack` runs in. */
  packDir: string;
  /** `packDir/dist` — exists only after runVpPack succeeded. */
  distDir: string;
  /** The committed-lockfile pins the install is verified against (#1715). */
  lock: StagingLock;
  cleanup: () => Promise<void>;
}

export interface VpSharedStagingWorkspace {
  /** The temp workspace root (holds the shared node_modules and all member dirs). */
  stagingRoot: string;
  /** The committed-lockfile pins the install is verified against (#1715). */
  lock: StagingLock;
  cleanup: () => Promise<void>;
}

export interface PrepareSharedVpStagingOptions {
  /** Every workspace member copied into the shared staging root. */
  members: readonly PackageInfo[];
  dependencyMap: ReadonlyMap<string, Record<string, string>>;
  /** The committed `pnpm-lock.yaml` resolutions (#1715). */
  lock: StagingLock;
}

export interface PrepareVpStagingOptions extends PrepareSharedVpStagingOptions {
  pkg: PackageInfo;
}

/**
 * Materialize one shared staged vp workspace for all workspace members (no
 * network): root manifest, member copies, and per-member staging manifests.
 */
export async function prepareSharedVpStagingWorkspace(
  options: PrepareSharedVpStagingOptions,
): Promise<VpSharedStagingWorkspace> {
  const { members, dependencyMap, lock } = options;
  const stagingRoot = await mkdtemp(join(tmpdir(), 'openelement-vp-pack-'));
  const cleanup = () => rm(stagingRoot, { recursive: true }).catch(() => undefined);
  try {
    writeFileSync(
      `${stagingRoot}/package.json`,
      formatJson(rootStagingPackageJsonFor(members, dependencyMap, lock)),
    );
    for (const member of members) {
      const base = member.dir.split('/').pop()!;
      const memberDir = `${stagingRoot}/${base}`;
      copyPackageDir(member.dir, memberDir);
      const sourceTsConfig = `${member.dir}/tsconfig.json`;
      if (existsSync(sourceTsConfig)) {
        writeFileSync(
          `${memberDir}/tsconfig.json`,
          formatJson(flattenTsConfigForStaging(sourceTsConfig)),
        );
      }
      writeFileSync(
        `${memberDir}/package.json`,
        formatJson(stagingPackageJsonFor(member, dependencyMap.get(member.name) ?? {}, lock)),
      );
    }
    return { stagingRoot, lock, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

/**
 * Prepare one member inside an already-staged shared workspace for `vp pack`.
 */
export function selectVpStagedPackage(
  shared: Pick<VpSharedStagingWorkspace, 'stagingRoot' | 'lock'>,
  pkg: PackageInfo,
): VpStagedWorkspace {
  const packDir = `${shared.stagingRoot}/${pkg.dir.split('/').pop()!}`;
  const distDir = `${packDir}/dist`;
  rmSync(distDir, { recursive: true, force: true });
  writeFileSync(`${packDir}/vite.config.ts`, vpPackConfigFile(vpPackEntries(pkg)));
  return {
    stagingRoot: shared.stagingRoot,
    packDir,
    distDir,
    lock: shared.lock,
    cleanup: () => Promise.resolve(),
  };
}

/**
 * Materialize the staged vp workspace files (no network): member copies,
 * workspace root manifest, per-member manifests and the pack config.
 */
export async function prepareVpStagingFiles(
  options: PrepareVpStagingOptions,
): Promise<VpStagedWorkspace> {
  const shared = await prepareSharedVpStagingWorkspace(options);
  try {
    const selected = selectVpStagedPackage(shared, options.pkg);
    return { ...selected, cleanup: shared.cleanup };
  } catch (error) {
    await shared.cleanup();
    throw error;
  }
}

const STAGING_COPY_SKIP = new Set(['node_modules', 'dist', 'package.json', 'tsconfig.json']);

/**
 * Resolve relative `extends` chains into a self-contained JSON tsconfig for the
 * staged member directory (`${stagingRoot}/${base}` sits one level below the
 * temp root, whereas `packages/<pkg>/tsconfig.json` extends `../../tsconfig.base.json`).
 */
export function flattenTsConfigForStaging(tsConfigPath: string): Record<string, unknown> {
  const readResult = ts.readConfigFile(tsConfigPath, ts.sys.readFile);
  if (readResult.error) {
    throw new Error(
      `[vp-pack] failed to read ${tsConfigPath}: ${ts.flattenDiagnosticMessageText(readResult.error.messageText, ' ')}`,
    );
  }
  const raw = (readResult.config ?? {}) as Record<string, unknown>;
  const extendsSpec = raw['extends'];
  if (typeof extendsSpec !== 'string') {
    return raw;
  }
  const candidate = resolve(dirname(tsConfigPath), extendsSpec);
  const parentPath =
    !existsSync(candidate) && existsSync(`${candidate}.json`) ? `${candidate}.json` : candidate;
  if (!existsSync(parentPath)) {
    throw new Error(
      `[vp-pack] ${tsConfigPath} extends '${extendsSpec}', which could not be resolved at ${parentPath}`,
    );
  }
  const parent = flattenTsConfigForStaging(parentPath);
  const { extends: _omitted, ...childRest } = raw;
  const parentCompilerOptions =
    typeof parent['compilerOptions'] === 'object' && parent['compilerOptions'] !== null
      ? (parent['compilerOptions'] as Record<string, unknown>)
      : {};
  const childCompilerOptions =
    typeof raw['compilerOptions'] === 'object' && raw['compilerOptions'] !== null
      ? (raw['compilerOptions'] as Record<string, unknown>)
      : {};
  return {
    ...parent,
    ...childRest,
    compilerOptions: {
      ...parentCompilerOptions,
      ...childCompilerOptions,
    },
  };
}

function copyPackageDir(src: string, dest: string): void {
  mkdirSync(dest, { recursive: true });
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    if (STAGING_COPY_SKIP.has(entry.name)) continue;
    if (entry.isFile() && entry.name.endsWith('.tgz')) continue;
    const from = `${src}/${entry.name}`;
    const to = `${dest}/${entry.name}`;
    if (entry.isDirectory()) copyPackageDir(from, to);
    else if (entry.isFile()) copyFileSync(from, to);
  }
}

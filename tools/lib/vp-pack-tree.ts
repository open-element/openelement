/**
 * The staged workspace tree: publish-scope walking, dist-to-src tree assembly and the per-package staging file copy that gives vp pack its temp workspace.
 */
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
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
  writeFileSync(to, readFileSync(from));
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

export interface PrepareVpStagingOptions {
  pkg: PackageInfo;
  /** pkg plus every workspace member its sources import. */
  members: readonly PackageInfo[];
  dependencyMap: ReadonlyMap<string, Record<string, string>>;
  /** The committed `pnpm-lock.yaml` resolutions (#1715). */
  lock: StagingLock;
}

/**
 * Materialize the staged vp workspace files (no network): member copies,
 * workspace root manifest, per-member manifests and the pack config.
 */
export async function prepareVpStagingFiles(
  options: PrepareVpStagingOptions,
): Promise<VpStagedWorkspace> {
  const { pkg, members, dependencyMap, lock } = options;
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
      writeFileSync(
        `${memberDir}/package.json`,
        formatJson(stagingPackageJsonFor(member, dependencyMap.get(member.name) ?? {}, lock)),
      );
    }
    const packDir = `${stagingRoot}/${pkg.dir.split('/').pop()!}`;
    writeFileSync(`${packDir}/vite.config.ts`, vpPackConfigFile(vpPackEntries(pkg)));
    return { stagingRoot, packDir, distDir: `${packDir}/dist`, lock, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

const STAGING_COPY_SKIP = new Set(['node_modules', 'dist', 'package.json']);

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

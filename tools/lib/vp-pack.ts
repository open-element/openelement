/**
 * vp pack staging: the npm payload generator.
 *
 * `vp pack` (vite-plus 1.0.0 / tsdown unbundle) is the sole code and
 * declaration generator for the packed npm tarballs. Its contract: the
 * tarball paths, the raw manifest shape (name/version/type/main/types and
 * exports with types+import+default over `src/*.js`/`src/*.d.ts`), and the
 * coordinator post-processing contract
 * (the internal pack post-processing notes, not published).
 *
 * The vp toolchain is staged per pack run in a temp workspace and never
 * enters the repository tree:
 *   - the staging root carries one `node_modules` with the pinned vite-plus
 *     toolchain, `vite` aliased to `@voidzero-dev/vite-plus-core` (a vp pack
 *     hard requirement — it refuses to run against real vite);
 *   - each staged package carries a manifest whose `dependencies` mirror the
 *     published derivation, so tsdown externalizes exactly the specifiers the
 *     published manifest declares (self-references included — published
 *     modules keep bare `@openelement/*` self-imports);
 *   - workspace members are symlinked under `node_modules/@openelement/` so
 *     declaration emit resolves cross-package types from source.
 *
 * The verified pack recipe (G0.5 probe, .zcode/workflow-drafts/g0-half-report.md):
 *   - the 8 client-runtime modules are explicit entries: no package-internal
 *     import edge keeps them reachable (they are resolved by file path at
 *     consumer build time, `runtimeModulePath`), so an entry-less pack drops
 *     their factory exports;
 *   - `fixedExtension: false` — under `type: "module"` the payload emits
 *     `.js`/`.d.ts`, which `runtimeModulePath`'s `.js` fallback resolves
 *     without any source change;
 *   - `treeshake: false` + `unbundle: true` — per-module output mirroring the
 *     source layout, nothing pruned;
 *   - JSON imports stay external (`deps.neverBundle`) and ship as verbatim
 *     assets, matching the `import ... with { type: "json" }` contract.
 */

import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { formatJson } from '@openelement/element/build-utils';
import { spawnCommand, type CommandResult } from '../repo/node-command.ts';
import { runWithOutput } from './process.ts';
import type { PackageInfo } from './package-graph.ts';

/**
 * The Router `openelement` bin entry (#1633), package-relative. One source
 * for two consumers: the pack entry list below (the module graph has no
 * public import edge to a bin target, so it must be an explicit entry) and
 * the packed manifest's `bin` declaration (tools/release/npm-manifest.ts
 * derives the emitted `./src/cli/cli.js` from this).
 */
export const ROUTER_BIN_ENTRY = 'src/cli/cli.ts' as const;

/** Pinned vp toolchain. Bump the core alias together with the CLI. */
export const VP_TOOLCHAIN = {
  vitePlus: '1.0.0',
  vitePlusCore: '1.0.0',
} as const;

/** The `vite` dev-dependency alias vp pack requires (hard check inside vp). */
export const VITE_ALIAS_SPEC = `npm:@voidzero-dev/vite-plus-core@${VP_TOOLCHAIN.vitePlusCore}`;

/**
 * Names the staging manifests deliberately alias to the vp toolchain instead of
 * the registry: every staging manifest declares `vite` as
 * `npm:@voidzero-dev/vite-plus-core@...` in its devDependencies, so the
 * installed `node_modules/vite` is the toolchain core (version 1.0.0), not the
 * lockfile's registry `vite`. #1715's direct pinning and installed-version
 * assertion therefore skip these names by construction; every other external
 * name is still pinned and verified.
 */
const STAGING_TOOLCHAIN_ALIAS_NAMES: ReadonlySet<string> = new Set(['vite', 'vite-plus']);

/**
 * The #868 client runtime modules, delivered by file path. `build-client.ts`
 * resolves them by path when it generates the consumer's client entry, and
 * that entry imports their factories by name — no package-internal import
 * edge keeps them reachable, so they are explicit pack entries. The two roots
 * (`island-scheduler`, `form-enhancement-loader`) resolve directly. Their relative
 * value imports also need stable emitted paths (G0.5 §2).
 */
export const ROUTER_CLIENT_RUNTIME_ENTRIES = [
  'src/vite/internal/ssg/island-scheduler.ts',
  'src/vite/internal/ssg/document-islands.ts',
  'src/vite/internal/ssg/document-island-catalogue.ts',
  'src/vite/internal/ssg/form-enhancement-loader.ts',
  'src/vite/internal/ssg/enhance-client.ts',
  'src/vite/internal/ssg/enhanced-history.ts',
  'src/vite/internal/ssg/form-enhance.ts',
  'src/vite/internal/ssg/island-lifecycle.ts',
  'src/vite/internal/ssg/morph-align.ts',
  'src/vite/internal/page-root-marker.ts',
  'src/vite/internal/ssg/morph-focus-restore.ts',
  'src/vite/internal/ssg/morph-scroll-restore.ts',
  'src/vite/internal/ssg/morph-webkit-fix.ts',
  // The generated entry's static document-services specifier is emitted as
  // text. Its resolver path has no import edge in the pack module graph.
  'src/vite/internal/ssg/element-document-services.ts',
] as const;

/** Strip ANSI color escapes for stable log scans. */
export function stripPackAnsi(text: string): string {
  // Intentional ANSI color stripping for log scans.
  // oxlint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;]*m/g, '');
}

/** Package exports as a subpath -> source-target record, or null when absent. */
function exportsMap(pkg: PackageInfo): Record<string, string> | null {
  const exports = pkg.exports;
  if (!exports || typeof exports !== 'object') return null;
  const map: Record<string, string> = {};
  for (const [subpath, target] of Object.entries(exports as Record<string, unknown>)) {
    if (typeof target !== 'string') {
      throw new Error(
        `[vp-pack] ${pkg.name}: export '${subpath}' is not a string target; ` +
          'the pack synthesizer only models string exports',
      );
    }
    map[subpath] = target;
  }
  return map;
}

function requireSrcModule(pkg: PackageInfo, subpath: string, target: string): string {
  const relative = target.replace(/^\.\//, '');
  if (!/^src\/.+\.(?:ts|tsx)$/.test(relative)) {
    throw new Error(
      `[vp-pack] ${pkg.name}: export '${subpath}' target '${target}' is not a src/*.ts module; ` +
        'the pack synthesizer only models src TypeScript entries',
    );
  }
  return relative;
}

/**
 * Non-TypeScript export targets the pack ships as verbatim assets (copied
 * through assembleVpPackageTree's publish-scoped payload pass, no compile
 * step). The first consumer is `@openelement/ui`'s `./theme.css` — the real
 * @theme role source the C2 handoff seated (imported by consumer Tailwind
 * builds; nothing to transpile).
 */
function isAssetExportTarget(pkg: PackageInfo, subpath: string, target: string): boolean {
  const relative = target.replace(/^\.\//, '');
  if (!/\.[^.]+$/.test(relative) || /\.(?:ts|tsx)$/.test(relative)) return false;
  if (!/^src\/.+/.test(relative)) {
    throw new Error(
      `[vp-pack] ${pkg.name}: asset export '${subpath}' target '${target}' must live under src/`,
    );
  }
  return true;
}

/**
 * Ambient-declaration export targets (`src/*.d.ts`): payload declarations
 * consumers load through tsconfig `types` (#1558's `./css-modules`). They are
 * not compile entries and no dist emission can ever carry their stem, so both
 * the entry list and the module triple must stay away from them — the packed
 * shape is the declaration itself, shipped verbatim.
 */
function isAmbientDeclarationTarget(pkg: PackageInfo, subpath: string, target: string): boolean {
  const relative = target.replace(/^\.\//, '');
  if (!relative.endsWith('.d.ts')) return false;
  if (!/^src\/.+/.test(relative)) {
    throw new Error(
      `[vp-pack] ${pkg.name}: ambient declaration export '${subpath}' target '${target}' ` +
        'must live under src/',
    );
  }
  return true;
}

/**
 * The pack entry list preserves exported modules, Router's generated-code
 * targets and bin, and Element's internal observation hook for packed tests.
 * Asset and ambient declaration targets are copied without compilation.
 */
export function vpPackEntries(pkg: PackageInfo): string[] {
  const map = exportsMap(pkg);
  if (!map || !map['.']) {
    throw new Error(`[vp-pack] ${pkg.name}: exports must define the "." entry`);
  }
  const entries: string[] = [];
  const push = (entry: string): void => {
    if (!entries.includes(entry)) entries.push(entry);
  };
  for (const [subpath, target] of Object.entries(map)) {
    if (isAssetExportTarget(pkg, subpath, target)) continue;
    if (isAmbientDeclarationTarget(pkg, subpath, target)) continue;
    push(requireSrcModule(pkg, subpath, target));
  }
  if (pkg.name === '@openelement/element') {
    push('src/internal/compiled/runtime/observability.ts');
  }
  if (pkg.name === '@openelement/router') {
    for (const entry of ROUTER_CLIENT_RUNTIME_ENTRIES) push(entry);
    // The bin target is not an exports subpath (bins are declared in the
    // manifest, written by the coordinator), so the pack needs it as an
    // explicit entry — the module graph has no public import edge to it.
    push(ROUTER_BIN_ENTRY);
  }
  return entries;
}

/** The staged `vite.config.ts` content for one package. */
export function vpPackConfigFile(entries: readonly string[]): string {
  return `// Generated by tools/lib/vp-pack.ts — do not edit.
// Verified recipe (G0.5): explicit client-runtime entries, unbundle, treeshake
// off, fixedExtension false (.js/.d.ts under type: module), JSON and CSS
// imports stay external and ship as verbatim assets.
export default {
  pack: {
    entry: ${JSON.stringify(entries, null, 2)},
    dts: true,
    treeshake: false,
    unbundle: true,
    fixedExtension: false,
    deps: { neverBundle: [/\\.json$/, /\\.css$/] },
  },
};
`;
}

/**
 * The raw packed manifest: name/version/type/main/types and an exports map
 * whose every subpath carries types+import+default over
 * `src/*.d.ts`/`src/*.js`. The coordinator's approved mutations (metadata,
 * dependencies, peers) are applied on top of exactly this object, and
 * `assertOnlyApprovedManifestChanges` guards the delta.
 */
export function synthesizedPackedManifest(pkg: PackageInfo): Record<string, unknown> {
  const map = exportsMap(pkg);
  if (!map || !map['.']) {
    throw new Error(`[vp-pack] ${pkg.name}: exports must define the "." entry`);
  }
  const exports: Record<string, unknown> = {};
  for (const [subpath, target] of Object.entries(map)) {
    if (isAmbientDeclarationTarget(pkg, subpath, target)) {
      // Ambient declaration (#1558's ./css-modules pattern): the payload is
      // the .d.ts itself, shipped verbatim (assembleVpPackageTree) — no
      // compile step, no js-module triple.
      exports[subpath] = { types: target, default: target };
      continue;
    }
    if (isAssetExportTarget(pkg, subpath, target)) {
      // Verbatim asset: no types, no module shapes — one default condition.
      exports[subpath] = { default: target };
      continue;
    }
    const modulePath = requireSrcModule(pkg, subpath, target);
    const stem = modulePath.replace(/\.(?:ts|tsx)$/, '');
    exports[subpath] = {
      types: `./${stem}.d.ts`,
      import: `./${stem}.js`,
      default: `./${stem}.js`,
    };
  }
  const root = exports['.'] as { import: string; types: string };
  return {
    name: pkg.name,
    version: pkg.version,
    type: 'module',
    main: root.import,
    types: root.types,
    exports,
  };
}

/**
 * The committed-lockfile pins the staging install uses (#1715): the
 * `pnpm-lock.yaml` importer resolutions for the DIRECT external entries, plus
 * the workspace members that resolve through the staging symlinks. Published
 * manifests keep their semver ranges; this pins only the ephemeral staging
 * manifest (direct entries and their installed versions), not the transitive
 * graph npm still resolves from package ranges.
 */
export interface StagingLock {
  readonly lockedVersions: ReadonlyMap<string, string>;
  readonly workspaceNames: ReadonlySet<string>;
}

/** The registry package a staging dependency entry names (alias-aware). */
export function stagedDependencyName(key: string, spec: string): string {
  if (!spec.startsWith('npm:')) return key;
  const rest = spec.slice('npm:'.length);
  const at = rest.lastIndexOf('@');
  return at > 0 ? rest.slice(0, at) : rest;
}

/**
 * Rewrite one derived dependency spec to the exact lockfile resolution. A
 * workspace member keeps its in-tree version; an external name without a
 * committed resolution fails closed instead of floating against the registry.
 */
function lockedStagingSpec(key: string, spec: string, lock: StagingLock, context: string): string {
  const name = stagedDependencyName(key, spec);
  if (STAGING_TOOLCHAIN_ALIAS_NAMES.has(key) || STAGING_TOOLCHAIN_ALIAS_NAMES.has(name))
    return spec;
  if (lock.workspaceNames.has(key) || lock.workspaceNames.has(name)) return spec;
  const version = lock.lockedVersions.get(name);
  if (version === undefined) {
    throw new Error(
      `[vp-pack] ${context}: ${name} has no committed pnpm-lock.yaml resolution for the ` +
        'staging install; run pnpm install so the lockfile records it before packing ' +
        '(an unpinned staging install is the #1715 float)',
    );
  }
  return spec.startsWith('npm:') ? `npm:${name}@${version}` : version;
}

/** The exact version a staging dependency entry must install to. */
function expectedStagingVersion(key: string, spec: string, lock: StagingLock): string {
  const name = stagedDependencyName(key, spec);
  if (STAGING_TOOLCHAIN_ALIAS_NAMES.has(key) || STAGING_TOOLCHAIN_ALIAS_NAMES.has(name)) return '';
  if (lock.workspaceNames.has(key) || lock.workspaceNames.has(name)) return '';
  const version = lock.lockedVersions.get(name);
  if (version === undefined) {
    throw new Error(`[vp-pack] staging dependency ${name} has no committed lock resolution`);
  }
  return version;
}

/**
 * The staged per-package manifest. `dependencies` mirror the published
 * derivation plus the package's own name — tsdown externalizes `dependencies`,
 * which is what keeps bare specifiers (self-imports included) in the emitted
 * modules. Peers are not staged: they never resolve in the shared install, and
 * the published manifest applies them in the coordinator's post-processing.
 *
 * With a `lock`, every external entry is written at the lockfile's exact
 * version; the published range derivation is untouched. The coordinator always
 * passes one through `prepareVpStagingFiles`; the omitted form exists to model
 * a pre-lock staging shape in fixtures.
 */
export function stagingPackageJsonFor(
  pkg: PackageInfo,
  dependencies: Record<string, string>,
  lock?: StagingLock,
): Record<string, unknown> {
  const stagedDependencies: Record<string, string> = {};
  for (const [key, spec] of Object.entries(dependencies)) {
    stagedDependencies[key] =
      lock === undefined ? spec : lockedStagingSpec(key, spec, lock, `staging ${pkg.name}`);
  }
  return {
    name: pkg.name,
    version: pkg.version,
    type: 'module',
    dependencies: { ...stagedDependencies, [pkg.name]: pkg.version },
    devDependencies: {
      vite: VITE_ALIAS_SPEC,
      'vite-plus': VP_TOOLCHAIN.vitePlus,
    },
  };
}

/**
 * The staged workspace root manifest: one install serves every member. It is
 * the union of the members' derived dependencies plus the pinned toolchain
 * dev-dependencies (the aliased `vite` among them). Workspace members are
 * excluded — they resolve through the `node_modules/@openelement/` symlinks,
 * never the registry (their pinned in-tree versions do not exist on npm
 * until the release publishes, and the minimumReleaseAge policy would
 * block them anyway). Registry peers that no member declares as dependencies
 * (lit, marked, ...) are deliberately absent too: tsdown keeps declared peers
 * external without resolving them.
 */
export function rootStagingPackageJsonFor(
  members: readonly PackageInfo[],
  dependencyMap: ReadonlyMap<string, Record<string, string>>,
  lock?: StagingLock,
): Record<string, unknown> {
  const memberNames = new Set(members.map((member) => member.name));
  const dependencies: Record<string, string> = {};
  for (const member of members) {
    for (const [name, spec] of Object.entries(dependencyMap.get(member.name) ?? {})) {
      if (memberNames.has(name)) continue;
      dependencies[name] =
        lock === undefined ? spec : lockedStagingSpec(name, spec, lock, 'staging root');
    }
  }
  return {
    name: 'openelement-vp-pack-staging',
    private: true,
    type: 'module',
    dependencies,
    devDependencies: {
      vite: VITE_ALIAS_SPEC,
      'vite-plus': VP_TOOLCHAIN.vitePlus,
    },
  };
}

/**
 * Structured vp pack diagnostics for one package run.
 *   - errors: ERROR/panic/failed lines — always FAIL.
 *   - unexpectedWarnings: any `warn`/`warning` line — FAIL (the verified
 *     recipe produces none).
 *   - unresolvedImports / disallowedUnresolved: `Could not resolve 'X'`
 *     diagnostics. A specifier the published manifest declares (deps, peers,
 *     self-name) is an expected external; anything else fails closed.
 */
export interface VpPackLogSummary {
  errors: string[];
  unexpectedWarnings: string[];
  unresolvedImports: string[];
  disallowedUnresolved: string[];
}

const VP_UNRESOLVED = /Could not resolve '([^']+)' in/;

/** The membership check `classifyVpPackLog` consults for allowed externals. */
export interface AllowedUnresolved {
  has(specifier: string): boolean;
}

export function classifyVpPackLog(
  output: string,
  allowedUnresolved: AllowedUnresolved,
): VpPackLogSummary {
  const errors: string[] = [];
  const unexpectedWarnings: string[] = [];
  const unresolvedImports: string[] = [];
  const disallowedUnresolved: string[] = [];
  for (const rawLine of stripPackAnsi(output).split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const unresolved = VP_UNRESOLVED.exec(line);
    if (unresolved) {
      const specifier = unresolved[1];
      unresolvedImports.push(specifier);
      if (!allowedUnresolved.has(specifier)) disallowedUnresolved.push(specifier);
      continue;
    }
    if (/\bERROR\b/.test(line) || /\bpanic\b/.test(line) || /\bfailed\b/i.test(line)) {
      errors.push(line.slice(0, 220));
      continue;
    }
    if (/\bwarn(?:ing)?\b/i.test(line)) {
      unexpectedWarnings.push(line.slice(0, 220));
    }
  }
  return { errors, unexpectedWarnings, unresolvedImports, disallowedUnresolved };
}

/**
 * Package-relative payload candidates: tracked files plus
 * untracked-but-not-gitignored ones, so gitignored scratch like `.mimosa/`
 * never ships.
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

/**
 * npm-files publish glob -> anchored RegExp for package-relative paths.
 * Supports the dialect the workspace manifests use: a double-asterisk slash
 * (any depth, including zero directories), a trailing double-asterisk
 * (everything below), a single asterisk (one segment), a question mark, and
 * bare names (exact file or directory prefix).
 */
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
    const char = pattern[index];
    if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    // Escape every regex metacharacter literally; whitelisting keeps
    // alphanumerics unescaped (a backslash before those changes meaning).
    // Written char-by-char rather than one big literal class: a dollar-sign
    // directly followed by a brace inside one literal confuses scanners that
    // mix regex and template lexing.
    else if (/[A-Za-z0-9_/]/.test(char)) source += char;
    else source += '\\' + char;
  }
  if (!/[*?]/.test(pattern)) {
    // A bare name selects the file itself and everything under it.
    source += '(?:/.*)?';
  }
  return new RegExp('^' + source + '$');
}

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

/**
 * Complete the staging: npm-install the shared node_modules (lifecycle
 * scripts off — the staged deps ship their platform binaries as optional
 * dependencies), then symlink every workspace member under
 * `node_modules/@openelement/` so declaration emit resolves cross-package
 * types from source.
 *
 * `--legacy-peer-deps` is part of the recipe, not an escape hatch: the
 * staging's `vite` is the vite-plus ALIAS (VITE_ALIAS_SPEC), and npm checks
 * engine peer ranges (e.g. `@tailwindcss/vite`'s `^5.2 || ^6 || ^7 || ^8`)
 * against the alias target's own VERSION number (`1.0.0`) — a numbering
 * artifact of the alias, not a real incompatibility. Without the flag, any
 * staged package whose source reaches a vite-engine peer (the router's
 * tailwind preset since C2) cannot resolve at all.
 */
/**
 * The staging install argv.
 *
 * `--include=dev` is REQUIRED, not cosmetic: the staging pins its toolchain
 * (`vite-plus` and the aliased vite-plus core) in `devDependencies` on purpose,
 * so the toolchain can never leak into a published package's runtime deps — and
 * npm derives `omit=dev` from an ambient `NODE_ENV=production` (a common CI /
 * shell setting). Without the explicit include, npm installs successfully while
 * silently skipping the toolchain, and the failure only surfaces later as an
 * ENOENT spawn of `<staging>/node_modules/.bin/vp`. The staging install must
 * therefore state its own environment instead of inheriting the caller's.
 */
export const VP_STAGING_INSTALL_ARGS: readonly string[] = [
  'install',
  '--include=dev',
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
  '--legacy-peer-deps',
];

/** The staged CLI `vp pack` runs; the host needs no global vp installation. */
export function vpStagingCliPath(stagingRoot: string): string {
  // npm's Windows shim is `vp.cmd` (CreateProcess cannot execute the
  // extensionless POSIX wrapper), so the staged CLI path must carry the
  // platform's shim suffix there. POSIX keeps the extensionless shim.
  return `${stagingRoot}/node_modules/.bin/vp${process.platform === 'win32' ? '.cmd' : ''}`;
}

/**
 * The spawn plan for the staged `vp pack` CLI.
 *
 * POSIX spawns the staged extensionless shim directly. Windows cannot: npm's
 * shim there is `vp.cmd`, and CreateProcess cannot execute a batch file. Passing
 * it to cmd.exe breaks on the quoting of a path that legitimately mixes `\`
 * and `/` (the first Windows gate run showed
 * `'"C:\...\vp.cmd"' is not recognized`), so Windows goes through
 * `npm exec`, which is already the proven cross-platform launcher in this file
 * (`installVpStagingWorkspace` spawns `npm` the same way) and resolves the
 * staging's LOCAL bin first.
 */
export function vpStagingPackSpawn(stagingRoot: string): { command: string; args: string[] } {
  const cli = vpStagingCliPath(stagingRoot);
  if (process.platform !== 'win32') return { command: cli, args: ['pack'] };
  return { command: 'npm', args: ['exec', '--', 'vp', 'pack'] };
}

/**
 * Fail fast with an actionable message when the staging toolchain did not land.
 * A missing binary must never reach the pack assembler as a bare spawn ENOENT.
 */
export function assertVpStagingCli(stagingRoot: string, installOutput = ''): void {
  const cli = vpStagingCliPath(stagingRoot);
  let usable = false;
  try {
    usable = statSync(cli).isFile() || statSync(cli).isSymbolicLink();
  } catch {
    usable = false;
  }
  if (usable) return;
  throw new Error(
    `[vp-pack] the staging toolchain CLI ${cli} is missing after npm install. ` +
      'The staging manifest declares vite-plus and the aliased vite-plus core in devDependencies, ' +
      'so an inherited production npm environment (NODE_ENV=production -> omit=dev) would skip them; ' +
      `the install must include dev dependencies.${installOutput ? `\n${installOutput}` : ''}`,
  );
}

/**
 * Verify the installed staging tree carries the exact DIRECT lockfile versions
 * the manifests asked for (#1715). npm resolving a direct entry differently (a
 * stale cache, a duplicate, a future re-resolution path) must fail closed
 * before the pack runs. Transitive ranges are not covered by this bounded
 * check; see the `StagingLock` boundary note.
 */
export function assertStagedDependencyVersions(stagingRoot: string, lock: StagingLock): void {
  const manifest = JSON.parse(readFileSync(`${stagingRoot}/package.json`, 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  for (const [key, spec] of Object.entries(manifest.dependencies ?? {})) {
    const expected = expectedStagingVersion(key, spec, lock);
    if (expected === '') continue;
    let installed = '';
    try {
      installed = (
        JSON.parse(readFileSync(`${stagingRoot}/node_modules/${key}/package.json`, 'utf8')) as {
          version?: unknown;
        }
      ).version as string;
    } catch {
      throw new Error(
        `[vp-pack] staging dependency ${key} is not installed at the staging root; ` +
          `the staging install did not honour the manifest (expected ${expected})`,
      );
    }
    if (installed !== expected) {
      throw new Error(
        `[vp-pack] staging dependency ${key} installed ${JSON.stringify(installed)} but ` +
          `pnpm-lock.yaml pins ${JSON.stringify(expected)}; the staging install re-resolved a ` +
          'floating range instead of the committed resolution',
      );
    }
  }
}

export async function installVpStagingWorkspace(
  staged: VpStagedWorkspace,
  members: readonly PackageInfo[],
): Promise<void> {
  const install = await runWithOutput('npm', [...VP_STAGING_INSTALL_ARGS], {
    cwd: staged.stagingRoot,
  });
  if (!install.success) {
    throw new Error(
      `[vp-pack] npm install failed in the vp staging workspace:\n${install.stdout}\n${install.stderr}`,
    );
  }
  // Fail fast, before the tarball assembler: a silently-skipped toolchain must
  // read as a toolchain error, not as an ENOENT from a later spawn.
  assertVpStagingCli(staged.stagingRoot, `${install.stdout}\n${install.stderr}`);
  assertStagedDependencyVersions(staged.stagingRoot, staged.lock);
  const scopeDir = `${staged.stagingRoot}/node_modules/@openelement`;
  mkdirSync(scopeDir, { recursive: true });
  for (const member of members) {
    if (!member.name.startsWith('@openelement/')) continue;
    const short = member.name.slice('@openelement/'.length);
    const link = `${scopeDir}/${short}`;
    try {
      // Resolved relative to the link's own directory (node_modules/@openelement/).
      symlinkSync(`../../${member.dir.split('/').pop()!}`, link);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error;
    }
  }
}

/**
 * Run `vp pack` in the staged package directory and return the combined
 * output for classification. The CLI comes from the staged node_modules —
 * the host needs no global vp installation.
 *
 * This is the repository's ONE surviving vp BUILT-IN call (the `vp fmt` /
 * `vp lint` / `vp check` built-ins are not the repo's tools: they discover
 * their own config, report a different verdict on this tree, and are never
 * invoked here). It is therefore also the one call that needs its own shield:
 * `vp pack` reads no input, so the spawn closes stdin (an inherited terminal
 * can turn an unexpected prompt into a release that hangs with no output) and
 * carries a hard budget (a wedged toolchain must fail the release with a
 * diagnosis, never block it). The abort kills the spawned CLI; a grandchild it
 * left behind in another process group is not ours to reap — the budget bounds
 * the wait, not the toolchain's internal process handling.
 *
 * Retirement condition (P5): this call, `vpStagingCliPath` and
 * `installVpStagingWorkspace` are the whole of the vp-pack coupling. It is
 * deletable the day a repository-owned Node packer (rolldown/tsdown configured
 * in-tree) emits the same unbundled per-module dist + declaration shape; the
 * verification is the existing tarball/manifest consumer checks, not a new
 * harness. If a second vp built-in appears anywhere in this repository, the
 * retirement did not happen — it spread.
 */
export const VP_PACK_TIMEOUT_MS = 10 * 60_000;

export async function runVpPack(
  staged: VpStagedWorkspace,
  timeoutMs: number = VP_PACK_TIMEOUT_MS,
): Promise<string> {
  const plan = vpStagingPackSpawn(staged.stagingRoot);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  let result: CommandResult;
  try {
    result = await spawnCommand(plan.command, {
      args: plan.args,
      cwd: staged.packDir,
      // Never the terminal: a build tool that waits on a stream must fail the
      // release instead of hanging it.
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
  const decoder = new TextDecoder();
  const output = `${decoder.decode(result.stdout)}\n${decoder.decode(result.stderr)}`;
  if (timedOut) {
    throw new Error(
      `[vp-pack] vp pack exceeded its ${timeoutMs} ms budget and was killed ` +
        `(cwd=${staged.packDir}). The staged toolchain stopped producing output; ` +
        `diagnose it before raising the budget:\n${stripPackAnsi(output)}`,
    );
  }
  if (!result.success) {
    throw new Error(`[vp-pack] vp pack exited ${result.code}:\n${stripPackAnsi(output)}`);
  }
  return output;
}

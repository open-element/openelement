/**
 * Staging manifests, log classification and glob mapping: the lockfile exact-version staging specs, the staging package.json builders, the vp pack log summary/allowed-unresolved classifiers and the publish-glob dialect.
 */
import { runWithOutput } from './process.ts';
import { DEV_SERVER_DEPENDENCY_OVERRIDES } from '../../packages/create/src/version.ts';
import type { PackageInfo } from './package-graph.ts';
import {
  STAGING_TOOLCHAIN_ALIAS_NAMES,
  VITE_ALIAS_SPEC,
  VP_TOOLCHAIN,
  exportsMap,
  stripPackAnsi,
} from './vp-pack-entries.ts';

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
export function expectedStagingVersion(key: string, spec: string, lock: StagingLock): string {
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
 * The types-only exports let declaration emission follow those bare specifiers
 * into the copied workspace sources while the JavaScript build keeps them external.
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
  const exports = Object.fromEntries(
    Object.entries(exportsMap(pkg) ?? {})
      .filter(([, target]) => /\.(?:ts|tsx)$/.test(target))
      .map(([subpath, target]) => [subpath, { types: target }]),
  );
  return {
    name: pkg.name,
    version: pkg.version,
    type: 'module',
    exports,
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
 * until the release publishes). Registry peers that no member declares as dependencies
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
    ...(dependencies['@hono/vite-dev-server'] && {
      overrides: { '@hono/vite-dev-server': DEV_SERVER_DEPENDENCY_OVERRIDES },
    }),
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

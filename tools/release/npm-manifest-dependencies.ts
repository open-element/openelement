/**
 * Published dependency derivation: the npm-only registry guard, the package.json imports shape, the lockfile/workspace resolution IO, the npm spec parser/ranges, deriveDependencies/deriveAllDependencies and applyPackageJsonOverrides.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { normalizeInternalDep, type PackageInfo } from '../lib/package-graph.ts';
import { extractStaticModuleSpecifiers } from '../lib/typescript-ast.ts';
import { BUGS, REPOSITORY, packedMetadata } from './npm-manifest.ts';
import { isPrivateInlinePackage } from '../lib/packed-private-inline.ts';

export interface DeriveDepsIo {
  readPkgJson: (dir: string) => { imports?: Record<string, string> };
  readRootJson: () => { imports?: Record<string, string> };
  readSrcFiles: (dir: string) => string[];
}

/**
 * npm is the only public registry (ADR-0161), and this module owns the ONE
 * policy that says so. The pack-time manifest projection here and the packed-
 * artifact scan in check-package-artifacts.ts both route through these
 * predicates, so the two cannot drift into different notions of "non-npm input".
 *
 * The two halves of a dependency pair are checked independently because either
 * can carry the spelling: the NAME (`@std/*`, `@jsr/*`, or a `jsr:`-prefixed
 * key) and the VALUE (a `jsr:` range, or an `npm:@std/` / `npm:@jsr/` / bare
 * `@std/` / `@jsr/` alias). A normal npm name with a normal range matches
 * neither, so a plain dependency is never rejected.
 */
const NON_NPM_NAME_FORMS = ['jsr:', '@jsr/', '@std/'] as const;
const NON_NPM_VALUE_FORMS = ['jsr:', 'npm:@jsr/', 'npm:@std/', '@jsr/', '@std/'] as const;

interface NonNpmRegistryInput {
  /** Which half of the dependency pair carries the non-npm spelling. */
  field: 'name' | 'value';
  /** The exact spelling found, e.g. `@std/`, `jsr:`, or `npm:@jsr/`. */
  form: string;
}

/** The non-npm spelling a module specifier or dependency value starts with. */
export function findNonNpmRegistrySpecifier(specifier: string): string | null {
  return NON_NPM_VALUE_FORMS.find((form) => specifier.startsWith(form)) ?? null;
}

/**
 * The policy core: which half of a `name`/`value` pair carries a non-npm
 * spelling, and which spelling it is. Returns null for an ordinary npm pair.
 */
export function findNonNpmRegistryInput(name: string, value: unknown): NonNpmRegistryInput | null {
  const nameForm = NON_NPM_NAME_FORMS.find((form) => name.startsWith(form));
  if (nameForm !== undefined) return { field: 'name', form: nameForm };
  if (typeof value !== 'string') return null;
  const valueForm = findNonNpmRegistrySpecifier(value);
  return valueForm === null ? null : { field: 'value', form: valueForm };
}

/**
 * The single throwing entry for dependency inputs (`where` names the surface:
 * a manifest path and section, a resolution label, a peer-dependency slot).
 * The message names the half that is actually illegal and the exact spelling
 * found — a dependency whose NAME is the problem never blames its version.
 */
export function assertNpmOnly(name: string, value: unknown, where: string): void {
  const input = findNonNpmRegistryInput(name, value);
  if (input === null) return;
  const message =
    input.field === 'name'
      ? `dependency '${name}' uses the non-npm registry name form '${input.form}'; ` +
        'npm is the only public registry — use an npm package name or remove it.'
      : `dependency '${name}' declares '${String(value)}' with the non-npm registry value form '${input.form}'; ` +
        'npm is the only public registry — replace it with an npm version range or remove it.';
  throw new Error(`[npm] ${where}: ${message}`);
}

/** Dependency-shaped sections a manifest can declare registry inputs in. */
const DEPENDENCY_SECTIONS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;

/**
 * Validate every dependency section of one manifest through the shared entry.
 * Peer and optional inputs never reach the `imports` projection, but they are
 * publication inputs all the same, so they are checked here rather than
 * surfacing later as a packed artifact violation.
 */
function assertNpmOnlyDependencySections(manifest: Record<string, unknown>, where: string): void {
  for (const section of DEPENDENCY_SECTIONS) {
    const record = manifest[section];
    if (!record || typeof record !== 'object') continue;
    for (const [name, value] of Object.entries(record as Record<string, unknown>)) {
      assertNpmOnly(name, value, `${where} ${section}`);
    }
  }
}

/**
 * Project a package.json dependency record into the `imports`-shaped
 * `npm:<name>@<version>` form the derivation consumes (dependency truth
 * lives in package.json `dependencies`).
 * `workspace:` values are internal (the source-import loop resolves them),
 * and `catalog:` values are workspace-private pnpm references, not published
 * npm ranges; both stay out of the projection. Non-npm inputs are rejected,
 * not filtered (assertNpmOnlyDependencySections).
 */
export function importsShapeFromPackageJson(
  manifest: Record<string, unknown>,
): Record<string, string> {
  assertNpmOnlyDependencySections(manifest, 'package.json');
  const out: Record<string, string> = {};
  const record = manifest.dependencies as Record<string, string> | undefined;
  for (const [name, value] of Object.entries(record ?? {})) {
    if (typeof value !== 'string') continue;
    if (value.startsWith('workspace:') || value.startsWith('catalog:')) continue;
    out[name] = `npm:${name}@${value}`;
  }
  return out;
}

/**
 * The workspace-wide specifier resolution set: the root manifest's dev
 * dependencies plus every member's dependencies and dev dependencies. This
 * mirrors how a bare specifier resolves inside the pnpm workspace, so
 * source-driven materialization derives the published dependencies from the
 * source scan alone.
 */
function workspaceResolutionImports(): Record<string, string> {
  const read = (path: string): Record<string, unknown> => {
    try {
      return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    } catch {
      return {};
    }
  };
  const merge = (
    label: string,
    manifest: Record<string, unknown>,
    into: Record<string, string>,
  ): void => {
    assertNpmOnlyDependencySections(manifest, label);
    for (const source of ['dependencies', 'devDependencies'] as const) {
      for (const [name, value] of Object.entries(
        (manifest[source] as Record<string, string> | undefined) ?? {},
      )) {
        if (typeof value !== 'string') continue;
        if (value.startsWith('workspace:') || value.startsWith('catalog:')) continue;
        into[name] = `npm:${name}@${value}`;
      }
    }
  };
  const out: Record<string, string> = {};
  merge('package.json', read('package.json'), out);
  try {
    for (const entry of readdirSync('packages', { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const path = `packages/${entry.name}/package.json`;
      merge(path, read(path), out);
    }
  } catch {
    // no packages dir (non-workspace invocation)
  }
  return out;
}

const defaultDeriveDepsIo: DeriveDepsIo = {
  readPkgJson: (dir) => ({
    imports: importsShapeFromPackageJson(JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'))),
  }),
  readRootJson: () => ({ imports: workspaceResolutionImports() }),
  readSrcFiles: (dir) => {
    const files: string[] = [];
    const scan = (d: string): void => {
      for (const entry of readdirSync(d, { withFileTypes: true })) {
        const path = `${d}/${entry.name}`;
        if (entry.isDirectory()) {
          if (entry.name === 'node_modules' || entry.name === 'dist') continue;
          scan(path);
        } else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) {
          files.push(readFileSync(path, 'utf8'));
        }
      }
    };
    try {
      scan(`${dir}/src`);
    } catch {
      // no src dir
    }
    return files;
  },
};

function parseNpmSpec(value: string, label: string): { name: string; version: string } | null {
  const specifierForm = findNonNpmRegistrySpecifier(value);
  if (specifierForm !== null) {
    throw new Error(
      `[npm] ${label} specifier '${value}' uses the non-npm registry form '${specifierForm}'; ` +
        'npm is the only public registry — replace it with an npm specifier or remove it.',
    );
  }
  const match = value.match(/^npm:(@[^/]+\/[^@/]+|[^@/]+)(?:@((?:\^|>=)?[\d.]+(?:-[\w.]+)?))?$/);
  if (!match) {
    if (value.startsWith('npm:')) throw new Error(`Invalid npm resolution '${value}' (${label})`);
    return null;
  }
  const name = match[1];
  const version = match[2]?.replace(/^(?:\^|>=)/, '');
  if (!version) {
    throw new Error(`npm dependency '${name}' (${label}) has no version; add an explicit version.`);
  }
  // A specifier can smuggle the spelling through its parsed halves
  // (`npm:jsr:foo@1.0.0`); the pair check is the same one the manifest
  // projection uses, so the message names the offending half.
  assertNpmOnly(name, version, label);
  return { name, version };
}

export function deriveDependencies(
  pkg: PackageInfo,
  allPackages: PackageInfo[],
  io: DeriveDepsIo = defaultDeriveDepsIo,
  rootImports: Record<string, string> = io.readRootJson().imports ?? {},
): Record<string, string> {
  const deps: Record<string, string> = {};
  const sourceSpecifiers = new Set<string>();
  const byName = new Map(allPackages.map((p) => [p.name, p]));

  // Internal workspace dependencies from source imports. External npm
  // dependencies are materialized source-driven from the workspace-wide
  // resolution set (loop below): the four retained packages derive their
  // dependencies from the source scan alone (verified against the published
  // 1.0.0-alpha.7 manifests). Workspace members are resolved internally; the
  // maintained url-pattern-list fork shares the @openelement scope but is
  // published outside the workspace, so the external resolution set owns its minimum.
  // Beta 3 closure (ADR-0205): compiler/protocol inline into Element, so
  // they never become packed dependencies. Element additionally scans the
  // private sources: their external imports (postcss, typescript, …) ship
  // inside Element's tarball and must materialize as Element dependencies.
  const scanDirs = [pkg.dir];
  if (pkg.name === '@openelement/element') {
    for (const dep of allPackages) {
      if (isPrivateInlinePackage(dep.name)) scanDirs.push(dep.dir);
    }
  }
  for (const dir of scanDirs) {
    for (const text of io.readSrcFiles(dir)) {
      for (const { value } of extractStaticModuleSpecifiers(text)) {
        sourceSpecifiers.add(value);
        const base = normalizeInternalDep(value, pkg.name);
        if (base === null || isPrivateInlinePackage(base)) continue;
        const depPkg = byName.get(base);
        if (depPkg) deps[base] = `>=${depPkg.version}`;
      }
    }
  }

  // External npm dependencies: every bare specifier (including package
  // subpaths such as `srvx/node` or `@scope/pkg/sub`) used by package source
  // that the workspace-wide resolution set (readRootJson) resolves must be
  // materialized as a dependency in the packed artifact. This includes
  // `@preact/signals-core`: it is the current sole signal implementation and
  // stays in `dependencies` (replaceable in the future — product source never
  // imports it directly).
  for (const specifier of sourceSpecifiers) {
    // Vite is an optional peer for both Element's build-time compiler/plugin
    // surface and Router's ./vite tooling; the consuming project supplies its
    // own Vite, so it must not become a hard runtime dependency.
    if (
      (pkg.name === '@openelement/element' || pkg.name === '@openelement/router') &&
      specifier === 'vite'
    ) {
      continue;
    }
    // TypeScript and PostCSS are optional peers of Element's build-time
    // compiler capability (ADR-0207 B4-12): pure runtime consumers install
    // neither, while build/dev consumers supply them in the host project.
    // Their peer ranges live in Element's source manifest
    // (peerDependenciesMeta.optional), not in the materialized hard set.
    if (
      pkg.name === '@openelement/element' &&
      (specifier === 'typescript' || specifier === 'postcss')
    ) {
      continue;
    }
    let lookupKey = specifier;
    let value = rootImports[lookupKey];
    if (typeof value !== 'string') {
      const pkgName = barePackageName(specifier);
      if (pkgName === null) continue;
      lookupKey = pkgName;
      value = rootImports[lookupKey];
      if (typeof value !== 'string') continue;
    }
    const spec = parseNpmSpec(value, `${pkg.name} resolution`);
    if (spec) {
      deps[dependencyKey(lookupKey, spec)] = dependencyRange(lookupKey, spec);
    }
  }

  return deps;
}

function barePackageName(specifier: string): string | null {
  if (
    specifier.startsWith('.') ||
    specifier.startsWith('/') ||
    specifier.startsWith('#') ||
    specifier.includes(':')
  ) {
    return null;
  }
  if (specifier.startsWith('@')) {
    const firstSlash = specifier.indexOf('/');
    if (firstSlash === -1) return null;
    const secondSlash = specifier.indexOf('/', firstSlash + 1);
    return secondSlash === -1 ? specifier : specifier.slice(0, secondSlash);
  }
  const slash = specifier.indexOf('/');
  return slash === -1 ? specifier : specifier.slice(0, slash);
}

// A bare source specifier that resolves to a differently named published
// package keeps its bare key in emitted source, so packed artifacts retain
// the name the source imports. Direct package names (such as TypeScript)
// resolve to themselves and are installed under their published name.
function dependencyKey(key: string, spec: { name: string }): string {
  return !key.includes(':') && key !== spec.name ? key : spec.name;
}

function dependencyRange(key: string, spec: { name: string; version: string }): string {
  // The JS compiler API no longer ships in typescript@7. Microsoft's
  // compatibility package provides it alongside an application's own tsc.
  if (spec.name === 'typescript') return 'npm:@typescript/typescript6@>=6.0.2';
  const range = `>=${spec.version}`;
  return !key.includes(':') && key !== spec.name ? `npm:${spec.name}@${range}` : range;
}

export function deriveAllDependencies(
  packages: PackageInfo[],
  io: DeriveDepsIo = defaultDeriveDepsIo,
): Map<string, Record<string, string>> {
  const rootImports = io.readRootJson().imports ?? {};
  return new Map(
    packages.map((pkg) => [pkg.name, deriveDependencies(pkg, packages, io, rootImports)]),
  );
}

export function applyPackageJsonOverrides(
  pkg: PackageInfo,
  pkgJson: Record<string, unknown>,
): void {
  const metadata = packedMetadata(pkg.name);
  pkgJson.type = 'module';
  pkgJson.repository = {
    ...REPOSITORY,
    directory: `packages/${pkg.name.replace(/^@openelement\//, '')}`,
  };
  pkgJson.homepage = metadata.homepage;
  pkgJson.bugs = BUGS;
  pkgJson.license = 'MIT';
  pkgJson.description = metadata.description;
  pkgJson.keywords = metadata.keywords;
  if (metadata.engines) pkgJson.engines = metadata.engines;
  if (metadata.sideEffects !== undefined) pkgJson.sideEffects = metadata.sideEffects;
  if (metadata.bin !== undefined) pkgJson.bin = metadata.bin;
  if (metadata.customElements !== undefined) pkgJson.customElements = metadata.customElements;
}

/**
 * Pack entries and the synthesized manifest: the Router bin/client-runtime entry
 * contract, the export-target classifiers, `vpPackEntries`, and the raw packed
 * manifest shape.
 */
import type { PackageInfo } from './package-graph.ts';

/** Package exports as a subpath -> source-target record, or null when absent. */
export function exportsMap(pkg: PackageInfo): Record<string, string> | null {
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
 * Compile entries declared through `bin`: a bin-only package (Create) ships
 * only its executable under `exports`-free `src/`, so its manifest `bin`
 * targets are the whole entry list. Router also declares bins and compiles
 * them the same way. Bin targets use the source `.ts` spelling; the packed
 * manifest rewrites them to `.js` when metadata is applied.
 */
function binEntries(pkg: PackageInfo): string[] {
  const bin = pkg.bin;
  if (bin === undefined) return [];
  const targets =
    typeof bin === 'string'
      ? [['bin', bin] as const]
      : Object.entries(bin).map(([alias, target]) => [alias, target] as const);
  const entries: string[] = [];
  for (const [alias, target] of targets) {
    if (typeof target !== 'string') {
      throw new Error(`[vp-pack] ${pkg.name}: bin '${alias}' target is not a string`);
    }
    const relative = target.replace(/^\.\//, '');
    if (!/^src\/.+\.(?:ts|tsx)$/.test(relative)) {
      throw new Error(
        `[vp-pack] ${pkg.name}: bin '${alias}' target '${target}' is not a src/*.ts module; ` +
          'the pack synthesizer only models src TypeScript entries',
      );
    }
    entries.push(relative);
  }
  return entries;
}

/**
 * Non-TypeScript export targets the pack ships as verbatim assets (copied
 * through `assembleVpPackageTree`'s publish-scoped payload pass, no compile
 * step). A package's `./theme.css` is one consumer.
 */
export function isAssetExportTarget(pkg: PackageInfo, subpath: string, target: string): boolean {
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
export function isAmbientDeclarationTarget(
  pkg: PackageInfo,
  subpath: string,
  target: string,
): boolean {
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
  const bins = binEntries(pkg);
  if ((!map || !map['.']) && bins.length === 0) {
    throw new Error(
      `[vp-pack] ${pkg.name}: exports must define the "." entry or the package must declare a bin entry`,
    );
  }
  const entries: string[] = [];
  const push = (entry: string): void => {
    if (!entries.includes(entry)) entries.push(entry);
  };
  if (map) {
    for (const [subpath, target] of Object.entries(map)) {
      if (isAssetExportTarget(pkg, subpath, target)) continue;
      if (isAmbientDeclarationTarget(pkg, subpath, target)) continue;
      push(requireSrcModule(pkg, subpath, target));
    }
  }
  if (pkg.name === '@openelement/router') {
    // The CLI entry loads its command module and thin floor-guard entry points
    // dynamically, so the unbundler needs them as explicit emit roots.
    for (const entry of [
      'src/cli/commands.ts',
      'src/cli/build.ts',
      'src/cli/dev.ts',
      'src/cli/start.ts',
      'src/cli/node-version.ts',
      'src/cli/static-serve.ts',
      'src/client/form-enhance.ts',
      'src/client/island-loader.ts',
    ]) {
      push(entry);
    }
  }
  // Bin targets are not exports subpaths (bins are declared in the manifest),
  // so the pack needs them as explicit entries — the module graph has no
  // public import edge to them. This is the whole entry list for bin-only
  // packages such as Create.
  for (const entry of bins) push(entry);
  return entries;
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
  if ((!map || !map['.']) && binEntries(pkg).length === 0) {
    throw new Error(
      `[vp-pack] ${pkg.name}: exports must define the "." entry or the package must declare a bin entry`,
    );
  }
  const exports: Record<string, unknown> = {};
  if (map) {
    for (const [subpath, target] of Object.entries(map)) {
      if (isAmbientDeclarationTarget(pkg, subpath, target)) {
        exports[subpath] = { types: target, default: target };
        continue;
      }
      if (isAssetExportTarget(pkg, subpath, target)) {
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
  }
  const manifest: Record<string, unknown> = {
    name: pkg.name,
    version: pkg.version,
    type: 'module',
  };
  // A bin-only package has no library entry: skip main/types/exports entirely.
  // The pack coordinator injects only the `./agent-docs.json` export (and the
  // caller adds bin metadata) when staging the installable artifact.
  const root = exports['.'] as { import: string; types: string } | undefined;
  if (root) {
    manifest.main = root.import;
    manifest.types = root.types;
  }
  if (Object.keys(exports).length > 0) manifest.exports = exports;
  return manifest;
}

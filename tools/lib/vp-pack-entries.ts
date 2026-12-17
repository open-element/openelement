import { runtimeSources } from '../../packages/router/src/vite/internal/runtime-module-path.ts';
/**
 * Pack entries and the synthesized manifest: the Router bin/client-runtime entry
 * contract, the export-target classifiers, `vpPackEntries`, and the raw packed
 * manifest shape.
 */
import type { PackageInfo } from './package-graph.ts';

import router from '../../packages/router/package.json' with { type: 'json' };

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
 * Non-TypeScript export targets the pack ships as verbatim assets (copied
 * through `assembleVpPackageTree`'s publish-scoped payload pass, no compile
 * step). The first consumer is `@openelement/ui`'s `./theme.css`.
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
    for (const name of runtimeSources.values()) push(`src/vite/internal/ssg/${name}.ts`);
    // The bin target is not an exports subpath (bins are declared in the
    // manifest, written by the coordinator), so the pack needs it as an
    // explicit entry — the module graph has no public import edge to it.
    for (const [alias, target] of Object.entries(router.bin))
      push(requireSrcModule(pkg, alias, target));
  }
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
  if (!map || !map['.']) {
    throw new Error(`[vp-pack] ${pkg.name}: exports must define the "." entry`);
  }
  const exports: Record<string, unknown> = {};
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

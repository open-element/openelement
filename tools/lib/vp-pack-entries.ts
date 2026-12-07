/**
 * Pack entries and the synthesized manifest: the pinned vp toolchain, the Router bin/client-runtime entry contract, the export-target classifiers, vpPackEntries/vpPackConfigFile and the packed raw manifest shape.
 */
import type { PackageInfo } from './package-graph.ts';
import { ROOT_DEV_PINS } from './root-dev-pins.ts';

/**
 * The Router `openelement` bin entry (#1633), package-relative. One source
 * for two consumers: the pack entry list below (the module graph has no
 * public import edge to a bin target, so it must be an explicit entry) and
 * the packed manifest's `bin` declaration (tools/release/npm-manifest.ts
 * derives the emitted `./src/cli/cli.js` from this).
 */
export const ROUTER_BIN_ENTRY = 'src/cli/cli.ts' as const;

/** Pinned vp toolchain derived from the workspace root manifest and lockfile. */
export const VP_TOOLCHAIN = {
  vitePlus: ROOT_DEV_PINS.vitePlus,
  vitePlusCore: ROOT_DEV_PINS.vitePlusCore,
} as const;

/** The `vite` dev-dependency alias vp pack requires (hard check inside vp). */
export const VITE_ALIAS_SPEC = `npm:@voidzero-dev/vite-plus-core@${VP_TOOLCHAIN.vitePlusCore}`;

/**
 * Names the staging manifests deliberately alias to the vp toolchain instead of
 * the registry: every staging manifest declares `vite` as
 * `npm:@voidzero-dev/vite-plus-core@...` in its devDependencies, so the
 * installed `node_modules/vite` is the pinned toolchain core, not the
 * lockfile's registry `vite`. #1715's direct pinning and installed-version
 * assertion therefore skip these names by construction; every other external
 * name is still pinned and verified.
 */
export const STAGING_TOOLCHAIN_ALIAS_NAMES: ReadonlySet<string> = new Set(['vite', 'vite-plus']);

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
  // Wave-5 split: the strategy installers are path-consumed by the emitted
  // client entry, so they need a stable packed .js path like the lifecycle module.
  'src/vite/internal/ssg/island-strategy-installers.ts',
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
    dts: { generator: 'oxc' },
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

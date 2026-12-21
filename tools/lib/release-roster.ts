/**
 * The retained release roster — the ONE list every release/dist tool derives
 * the published package set from.
 *
 * Authority: the tracked `docs/release/release-state.json` (release-state
 * schema v4). The roster's DECLARATION ORDER is the publish-priority order
 * (dependency-lean packages first), so `releasePublishOrder` derives its
 * ranking from this list instead of re-spelling a hand-written permutation.
 * `PUBLISHED_PACKAGE_NAMES` is the subset whose dist-tags are registry truth
 * (schema v4: an unpublished package carries no registry object); the release
 * evidence contract collects exactly that subset.
 *
 * A new retained package enters by editing release-state.json (a reviewed
 * release-act change); the derived consumers below then see it automatically
 * and their own fail-closed checks (coverage assertions, unknown-name
 * refusals) force any per-package classification the tools still need.
 */
import releaseState from '../../docs/release/release-state.json' with { type: 'json' };

/** The release-line version the retained packages carry (`1.0.0-alpha.N`). */
export const PACKAGE_VERSION: string = releaseState.sourceVersion;

/** Public index generated for each retained package during packing. */
export const PACKAGED_MANUAL_EXPORT = './agent-docs.json';

/** Every retained package name, in release-state declaration (publish-priority) order. */
export const RETAINED_PACKAGE_NAMES: readonly string[] = Object.freeze(
  releaseState.packages.map((entry) => entry.name),
);

/** The retained packages whose registry dist-tags are tracked release truth. */
export const PUBLISHED_PACKAGE_NAMES: readonly string[] = Object.freeze(
  releaseState.packages.filter((entry) => entry.status === 'published').map((entry) => entry.name),
);

/** How many packages the retained release line carries. */
export const PACKAGE_COUNT: number = RETAINED_PACKAGE_NAMES.length;

/** Independently versioned documentation product outside the framework train. */
export const OROS_DIR = 'oros';

/** Resolve --packages in request order. Publishing then applies dependency order. */
export function resolvePackageNames<T>(
  names: readonly string[],
  byShort: ReadonlyMap<string, T>,
  hint = '',
): Set<T> {
  const selected = new Set<T>();
  for (const raw of names) {
    const name = raw.trim();
    const value = byShort.get(name.replace(/^@openelement\//, ''));
    if (value === undefined) {
      throw new Error(
        `unknown package "${name}" (expected ${[...byShort.keys()].join(', ')}${hint})`,
      );
    }
    selected.add(value);
  }
  if (!selected.size) throw new Error('--packages needs at least one package name');
  return selected;
}

/** The version a package.json declares, or null when absent/invalid. */
export function readConfigVersion(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as { version?: unknown };
    return typeof parsed.version === 'string' ? parsed.version : null;
  } catch {
    return null;
  }
}

/**
 * The package manifests whose `version` is a release-line stamp point, in
 * release-state declaration order — DERIVED from the ONE retained roster
 * (`tools/lib/release-roster.ts` → `docs/release/release-state.json`), never a
 * second hand-written list (audit S4-07). A new retained package enters by
 * editing release-state.json; the stamp walk then reaches its manifest
 * automatically.
 */
export const PACKAGE_CONFIGS: readonly string[] = Object.freeze(
  RETAINED_PACKAGE_NAMES.map(
    (name) => `packages/${name.replace(/^@openelement\//, '')}/package.json`,
  ),
);

/** Resolve a `--packages` name list to PACKAGE_CONFIGS paths (T7 per-package mode). */
export function resolvePackageSubset(names: readonly string[]): string[] {
  const byShort = new Map(PACKAGE_CONFIGS.map((path) => [path.split('/')[1], path] as const));
  return [...resolvePackageNames(names, byShort, ', optionally @openelement/-scoped')];
}

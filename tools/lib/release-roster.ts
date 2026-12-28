/**
 * The retained release roster — the ONE list every release/dist tool derives
 * the published package set from.
 *
 * Authority: the tracked `docs/release/release-state.json` (release-state
 * schema v4). The roster's DECLARATION ORDER is the publish-priority order
 * (dependency-lean packages first), so `releasePublishOrder` derives its
 * ranking from this list instead of re-spelling a hand-written permutation.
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

/**
 * Workspace-private `packages/*` manifests that stay on the shared release
 * line with the public packages (ADR-0205: inlined compiler/protocol and the
 * no-longer-published UI). The stamp writer and the release-consistency
 * checker both cover all six `packages/<name>/package.json` manifests.
 */
export const PRIVATE_PACKAGE_MANIFEST_PATHS = [
  'packages/compiler/package.json',
  'packages/protocol/package.json',
  'packages/ui/package.json',
] as const;

/** How many packages the retained release line carries. */
export const PACKAGE_COUNT: number = RETAINED_PACKAGE_NAMES.length;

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

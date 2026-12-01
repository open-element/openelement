/**
 * Shared fixtures for the vp pack suites.
 *
 * Extracted from `vp-pack.test.ts` (1139 lines) by the Alpha18 size pass:
 * `pkg`/`ELEMENT_EXPORTS` build package-graph inputs and `lockFixture` builds a
 * staging lock; the scenario suites import them instead of duplicating them.
 */
import type { PackageInfo } from './package-graph.ts';
import type { StagingLock } from './vp-pack.ts';

export function pkg(
  name: string,
  exports: Record<string, string>,
  dir = `packages/foo`,
): PackageInfo {
  return {
    name,
    version: '1.0.0-test',
    dir,
    deps: [],
    exports,
    importKeys: new Set(),
    importValues: {},
  };
}

export const ELEMENT_EXPORTS: Record<string, string> = {
  '.': './src/index.ts',
  './vite': './src/vite.ts',
};
export function lockFixture(
  versions: Record<string, string>,
  workspace: readonly string[] = [],
): StagingLock {
  return {
    lockedVersions: new Map(Object.entries(versions)),
    workspaceNames: new Set(workspace),
  };
}

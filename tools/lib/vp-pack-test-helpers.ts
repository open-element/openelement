/**
 * Shared fixtures for the vp-pack suites: the package-info factory, the
 * Element export map and the staging-lock fixture. One named helpers module
 * keeps the three split test files from importing each other.
 */
import type { StagingLock } from './vp-pack-manifests.ts';
import type { PackageInfo } from './package-graph.ts';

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

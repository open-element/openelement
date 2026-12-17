/**
 * S4-07 guard: the publish package list is DERIVED from the release-state
 * roster — one list, no second hand-written copy.
 *
 * Authority: `docs/release/release-state.json`. `tools/lib/release-roster.ts`
 * projects it, and the release gates consume the projection in the
 * publish-priority order and the packed
 * artifact policy partition. Consumer form: each derivation is checked against
 * the tracked JSON and against its own fail-closed behavior (an unranked
 * package, a dependency-order violation, a missing layering row).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  PACKAGE_VERSION,
  PUBLISHED_PACKAGE_NAMES,
  RETAINED_PACKAGE_NAMES,
} from '../lib/release-roster.ts';
import { ALLOWED_DEPENDENCY_DIRECTION } from '../release/check-package-graph.ts';
import { releasePublishOrder } from '../lib/package-graph.ts';
import {
  NODE_FREE_PACKAGES,
  RUNTIME_FREE_PACKAGES,
} from '../release/check-package-artifacts-policy.ts';
import type { PackageInfo } from '../lib/package-graph.ts';

const repoRoot = join(import.meta.dirname!, '..', '..');

interface TrackerStateEntry {
  name: string;
  status: 'published' | 'unpublished';
}

async function trackedState(): Promise<{ sourceVersion: string; entries: TrackerStateEntry[] }> {
  const parsed = JSON.parse(
    await readFile(join(repoRoot, 'docs/release/release-state.json'), 'utf8'),
  ) as { sourceVersion: string; packages: TrackerStateEntry[] };
  return { sourceVersion: parsed.sourceVersion, entries: parsed.packages };
}

/** A minimal package-graph node for order tests. */
function packageInfo(name: string, deps: readonly string[] = []): PackageInfo {
  return {
    name,
    version: PACKAGE_VERSION,
    dir: `packages/${name.replace('@openelement/', '')}`,
    deps: [...deps],
    exports: {},
    importKeys: new Set(),
    importValues: {},
  };
}

test('S4-07: the roster is exactly the tracked release-state roster', async () => {
  const state = await trackedState();
  expect(PACKAGE_VERSION).toEqual(state.sourceVersion);
  expect(RETAINED_PACKAGE_NAMES).toEqual(state.entries.map((entry) => entry.name));
  expect(PUBLISHED_PACKAGE_NAMES).toEqual(
    state.entries.filter((entry) => entry.status === 'published').map((entry) => entry.name),
  );
  expect(new Set(RETAINED_PACKAGE_NAMES).size).toEqual(RETAINED_PACKAGE_NAMES.length);
  expect(RETAINED_PACKAGE_NAMES.length > 0).toBeTruthy();
});

test('S4-07: publish priority derives from the roster declaration order', () => {
  const graph = RETAINED_PACKAGE_NAMES.map((name) => packageInfo(name));
  expect(releasePublishOrder(graph).map((pkg) => pkg.name)).toEqual([...RETAINED_PACKAGE_NAMES]);

  // Unranked packages publish last; a dependency-order violation still fails
  // closed (roster order cannot be trusted to satisfy the edges).
  const unranked = [...graph, packageInfo('@example/tool')];
  expect(releasePublishOrder(unranked).at(-1)?.name).toEqual('@example/tool');
  const invalid = graph.map((pkg) =>
    pkg.name === RETAINED_PACKAGE_NAMES[0]
      ? { ...pkg, deps: [RETAINED_PACKAGE_NAMES.at(-1)!] }
      : pkg,
  );
  expect(() => releasePublishOrder(invalid)).toThrow('appears before dependency');
});

test('S4-07: the packed-artifact policy partitions the roster (no second list)', () => {
  const runtimeFree = [...RUNTIME_FREE_PACKAGES];
  const nodeHosted = [...NODE_FREE_PACKAGES];
  expect([...runtimeFree, ...nodeHosted].sort()).toEqual([...RETAINED_PACKAGE_NAMES].sort());
  expect(runtimeFree.some((name) => nodeHosted.includes(name))).toBeFalsy();
});

test('S4-07: every retained package owns a dependency-direction row', () => {
  for (const name of RETAINED_PACKAGE_NAMES) {
    expect(Object.hasOwn(ALLOWED_DEPENDENCY_DIRECTION, name), name).toBeTruthy();
  }
});

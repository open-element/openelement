/**
 * S4-07 guard: the publish package list is DERIVED from the release-state
 * roster — one list, no second hand-written copy.
 *
 * Authority: `docs/release/release-state.json`. `tools/lib/release-roster.ts`
 * projects it, and the release gates consume the projection: the evidence
 * contract's dist-tag package set, the publish-priority order, and the packed
 * artifact policy partition. Consumer form: each derivation is checked against
 * the tracked JSON and against its own fail-closed behavior (an unranked
 * package, a dependency-order violation, a missing layering row).
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { stripComments } from '../lib/text.ts';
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
import { RELEASE_PACKAGES } from '../release/evidence-bind-contract.ts';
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

test('S4-07: the release evidence package list IS the roster projection', () => {
  expect(RELEASE_PACKAGES).toEqual(PUBLISHED_PACKAGE_NAMES);
  expect(RELEASE_PACKAGES.length > 0).toBeTruthy();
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

/**
 * The implementation modules allowed to name retained packages because the
 * list IS their classification — a per-package row set, registry metadata, or
 * a consumer harness's install subset — not a second copy of the roster.
 * Every entry is explicit: a new module that needs one has to justify it here.
 */
const CLASSIFICATION_TABLES: ReadonlyMap<string, string> = new Map([
  [
    'tools/release/check-package-graph.ts',
    'dependency-direction layering table (ALLOWED_DEPENDENCY_DIRECTION): one explicit row per package is the contract',
  ],
  [
    'tools/release/npm-manifest.ts',
    'npm registry metadata tables (PACKAGE_TAGS / ENGINES / BINS): per-package publication facts',
  ],
  [
    'tools/release/check-package-artifacts-policy.ts',
    'per-package packed-artifact host/runtime scan classification tables',
  ],
  [
    'tools/release/check-package-artifacts-scans.ts',
    'per-package packed-artifact scan special cases',
  ],
  ['tools/release/publish-npm-pack.ts', 'router-specific declaration-closure subset'],
  ['tools/lib/vp-pack-entries.ts', 'per-package packaging entry shims'],
  ['tools/repo/ts7-shadow-gate.ts', 'ts7 shadow consumer matrix: package entry lists'],
  [
    'tools/repo/check-signal-protocol-boundary.ts',
    'protected-package boundary: the two packages that carry the protocol signal contract',
  ],
]);

/** Consumer harnesses name the subset of packages their harness app installs. */
const HARNESS_PREFIXES = ['tools/release/consumer-', 'tools/release/published-consumer-'];

/** Every non-test implementation module under tools/, repo-relative POSIX paths. */
async function toolImplementationFiles(): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(join(repoRoot, 'tools'), {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
    if (/\.(?:test|spec)\.ts$/u.test(entry.name)) continue;
    const path = join(entry.parentPath, entry.name).slice(repoRoot.length + 1);
    if (path.includes('__tests__/') || path.includes('/fixtures/')) continue;
    files.push(path.split('\\').join('/'));
  }
  return files.sort();
}

test('S4-07: no non-allowlisted tool re-spells the package list', async () => {
  const files = await toolImplementationFiles();
  expect(files.length, 'tools/ implementation scan found no files').toBeGreaterThan(0);
  const offenders: string[] = [];
  const classificationHits = new Set<string>();
  const harnessHits = new Set<string>();
  for (const file of files) {
    // Comments state history/ownership; imports name real modules. Neither is
    // a roster copy, so the literal check runs over code only.
    const code = stripComments(await readFile(join(repoRoot, file), 'utf8'))
      .split('\n')
      .filter((line) => !/^\s*import\b/u.test(line) && !/^\s*\}?\s*from\s+['"]/u.test(line))
      .join('\n');
    // A second roster copy can appear either as package names or as the
    // release-line manifest paths; both spellings are the same duplication.
    const named = RETAINED_PACKAGE_NAMES.filter(
      (name) =>
        code.includes(`'${name}'`) ||
        code.includes(`'packages/${name.replace(/^@openelement\//, '')}/package.json'`),
    );
    if (named.length < 2) continue;
    if (CLASSIFICATION_TABLES.has(file)) {
      classificationHits.add(file);
      continue;
    }
    if (HARNESS_PREFIXES.some((prefix) => file.startsWith(prefix))) {
      harnessHits.add(file);
      continue;
    }
    offenders.push(`${file} carries ${named.join(', ')}`);
  }
  expect(
    offenders,
    `a second hand-written package list must derive from tools/lib/release-roster.ts:\n${offenders.join('\n')}`,
  ).toEqual([]);
  // The allowlist is live, not a stale waiver: every classification module
  // still carries its multi-package table, and at least one harness module
  // still carries its install subset.
  expect([...classificationHits].sort()).toEqual([...CLASSIFICATION_TABLES.keys()].sort());
  expect(harnessHits.size).toBeGreaterThan(0);
});

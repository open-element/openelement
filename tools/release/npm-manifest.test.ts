/**
 * M4-03 guard: one description truth per retained package, and metadata
 * parity that actually compares the packed artifact with that truth.
 *
 * Before this guard the protocol/compiler workspace manifests carried a second
 * `description` (already drifted from the packed one), while pack-surface only
 * compared a packed tarball against the same `PACKAGE_DESCRIPTIONS` table that
 * wrote it — a self-referential "weak tuple". The source manifests are now
 * description-free, `packedMetadata()` fails closed outside the retained line,
 * and this test holds the whole retained set to the one owner.
 */
import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { RETAINED_PACKAGE_NAMES } from '../repo/project-constants.ts';
import { packedMetadata } from './npm-manifest.ts';
import { findMetadataViolations } from './pack-surface-scan.ts';

const REPO_ROOT = new URL('../..', import.meta.url);

function sourceManifestPath(name: string): string {
  return `packages/${name.replace('@openelement/', '')}/package.json`;
}

/** A packed `package.json` that carries exactly the expected facade metadata. */
function packedManifest(name: string, overrides: Record<string, unknown> = {}) {
  const metadata = packedMetadata(name);
  return {
    name,
    version: '1.0.0-alpha.19',
    description: metadata.description,
    homepage: metadata.homepage,
    keywords: metadata.keywords,
    engines: metadata.engines,
    sideEffects: metadata.sideEffects,
    ...(metadata.bin ? { bin: metadata.bin } : {}),
    ...(metadata.customElements ? { customElements: metadata.customElements } : {}),
    ...overrides,
  };
}

test('every retained package declares one non-empty description in its owner table', () => {
  // The key set is the retained line: no extra and no missing entry can hide
  // behind an optional lookup.
  const descriptions = new Set<string>();
  for (const name of RETAINED_PACKAGE_NAMES) {
    const metadata = packedMetadata(name);
    expect(typeof metadata.description, name).toEqual('string');
    expect(metadata.description.length, name).toBeGreaterThan(0);
    descriptions.add(metadata.description);
  }
  expect(descriptions.size).toEqual(RETAINED_PACKAGE_NAMES.length);
});

test('the workspace manifests carry NO second description truth', async () => {
  for (const name of RETAINED_PACKAGE_NAMES) {
    const path = sourceManifestPath(name);
    const source = JSON.parse(await readFile(new URL(path, REPO_ROOT), 'utf8')) as {
      description?: unknown;
    };
    expect(
      source.description,
      `${path}: the packed description has ONE owner (PACKAGE_DESCRIPTIONS in ` +
        'tools/release/npm-manifest.ts); remove this second copy',
    ).toBeUndefined();
  }
});

test('packedMetadata fails closed for a package outside the retained line', () => {
  expect(() => packedMetadata('@openelement/not-a-package')).toThrow('not a retained package');
  expect(() => packedMetadata('some-third-party')).toThrow('not a retained package');
});

test('metadata parity compares the packed manifest with the one description owner', () => {
  for (const name of RETAINED_PACKAGE_NAMES) {
    const expected = packedMetadata(name);
    // The full facade passes.
    expect(findMetadataViolations(name, packedManifest(name), expected), name).toEqual([]);
    // A dropped description is a parity violation, not an exempt optional.
    const withoutDescription = packedManifest(name);
    delete (withoutDescription as { description?: unknown }).description;
    const dropped = findMetadataViolations(name, withoutDescription, expected);
    expect(dropped.map((violation) => violation.message).join('\n'), name).toContain('description');
    // A drifted description is a parity violation.
    const drifted = findMetadataViolations(
      name,
      packedManifest(name, { description: 'some other description' }),
      expected,
    );
    expect(drifted.map((violation) => violation.message).join('\n'), name).toContain('description');
  }
});

/**
 * Managed peer set single ownership (S3-10).
 *
 * The import rule (`module-compilation.ts`) and the generated
 * `peerDependencies` block (`publish-manifest.ts`) both derive from
 * `managed-peers.ts`. The behavioural suites pin each half (T7b, T7c), but a
 * semantically-equivalent hand-written copy inside a consumer would keep every
 * behavioural test green and only drift later — the exact defect this row
 * records. This guard pins that there is exactly ONE source, modelled on the
 * S3-08 client-entry-virtual-id guard.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { expect, test } from 'vitest';

const SOURCE_DIR = new URL('../../src/internal/compiler/component-package-build/', import.meta.url);

function read(name: string): string {
  return readFileSync(new URL(name, SOURCE_DIR), 'utf8');
}

/** A local `MANAGED_PEER_PACKAGES` declaration (the second-source shape). */
const LOCAL_DECLARATION = /(?:const|let|var)\s+MANAGED_PEER_PACKAGES\s*[:=]/;

test('the managed peer set has exactly ONE owner (S3-10)', () => {
  const owner = read('managed-peers.ts');
  expect(owner).toContain(
    "export const MANAGED_PEER_PACKAGES = ['@openelement/element'] as const;",
  );
  // Both the generated `peerDependencies` range and `readComponentManifest`
  // share ONE range function (`runtimeVersionRange` in component-package-manifest.ts):
  // the peer owner calls it rather than spelling a range template of its own.
  expect(owner).toContain('runtimeVersionRange(versions[name])');
  expect(owner).not.toMatch(/['"`]>=\$\{/);

  // The import rule must IMPORT the owner and use the binding — a local
  // declaration is an equivalent second set that no behavioural test can
  // distinguish until it drifts (which is how this row's defect survived).
  const importRule = read('module-compilation.ts');
  expect(importRule).toContain("import { MANAGED_PEER_PACKAGES } from './managed-peers.ts';");
  expect(
    LOCAL_DECLARATION.test(importRule),
    'module-compilation.ts declares a local peer set',
  ).toBe(false);
  // No bare peer-name literal can re-introduce a local set beside the import.
  expect(importRule).not.toMatch(/['"]@openelement\/element['"]/);
  expect(importRule).not.toMatch(/['"]@openelement\/protocol['"]/);

  // The generated package.json must derive its block from the owner. Its
  // version record is typed by `ManagedPeerVersions` (keyed off the SAME
  // constant), so the type checker already rejects a missing/misspelled peer
  // name there.
  const publishManifest = read('publish-manifest.ts');
  expect(publishManifest).toContain('managedPeerDependencies({');
  expect(
    LOCAL_DECLARATION.test(publishManifest),
    'publish-manifest.ts declares a local peer set',
  ).toBe(false);

  // Whole-directory check: the owner is the only file that DECLARES the set.
  const declaringSources = readdirSync(SOURCE_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .filter((entry) => LOCAL_DECLARATION.test(read(entry.name)))
    .map((entry) => entry.name);
  expect(declaringSources).toEqual(['managed-peers.ts']);
});

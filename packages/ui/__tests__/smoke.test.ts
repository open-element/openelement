/** Verify the generated declaration roster and the public package surface. */
import { expect, test } from 'vitest';

// Frozen 6-component roster (owner ruling 2026-10-07, #1557): the four
// zero-interaction components retired to CSS recipes in the create starter.
const EXPECTED_TAGS = [
  'open-button',
  'open-input',
  'open-theme-toggle',
  'open-code-block',
  'open-dialog',
  'open-dropdown',
];

test('open-ui - index exports manifest (WC Package Protocol)', async () => {
  const mod = await import('../src/index.ts');
  expect(mod.manifest, 'manifest export should exist').toEqual(expect.anything());
  expect(typeof mod.manifest).toEqual('object');
  expect(mod.manifest.packageName).toEqual('@openelement/ui');
  expect(mod.manifest.declarations.map((decl) => decl.tagName)).toEqual(EXPECTED_TAGS);
});

test('open-ui - the bulk registration surface is RETIRED, not merely empty', async () => {
  // `registerOpenUi` was an empty compatibility surface: it registered nothing
  // because every first-party element migrated to the generated lane. Its own
  // shim entry (#28) said "delete with the next breaking alpha", and alpha.16 is
  // that alpha, so it is GONE rather than still published-and-empty.
  const root = await import('../src/index.ts');
  expect('registerOpenUi' in root).toEqual(false);
  // The exit is a retirement, not a gap: every element is still exported and
  // still registers itself through the build (the next test pins that).
  expect(root.manifest).toBeDefined();
});

test('open-ui - every component module exports the function-component face', async () => {
  // All six are generated: each module exports the authored function as
  // `default` plus its platform facts as `openElement`. None exports a class —
  // the element constructor exists only in the build output.
  for (const name of EXPECTED_TAGS) {
    const generated = await import(`../src/${name}.tsx`);
    expect(typeof generated.default, `${name} must export its function`).toEqual('function');
    expect(generated.openElement, `${name} must export its platform facts`).toMatchObject({
      root: 'shadow',
    });
  }
});

import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { resolvePackageIslandProvider } from '../src/vite/internal/package-island-provider.ts';

// Characterization of the package-island façade read behind named constructor
// re-exports (F1-F4). Every assertion pins the function's RESULT only — the
// provider id or `undefined` — never how it was computed, so moving the parse
// from Vite's deprecated `parseAst` entry to the supported one must keep them
// green. G1 is the RED marker for that move.

const facadeId = '/node_modules/@proof/ui/entry.js';
const providerId = '/node_modules/@proof/ui/compiler-output.js';
const otherId = '/node_modules/@proof/ui/another-output.js';

/** A retained authoring façade that imports the provider next to another module. */
function buildFacade(code: string) {
  return { id: facadeId, code, importedIds: [providerId, otherId] };
}

/** A `resolveTarget` stub that knows ONE module: `source` resolves to the provider. */
function resolveOne(source: string, exportNames: readonly string[]) {
  const targets = new Map([[source, { id: providerId, exportNames }]]);
  return (requested: string, importer: string) => {
    expect(importer).toBe(facadeId);
    return Promise.resolve(targets.get(requested));
  };
}

test('F1: string-literal export names are forwarded like identifiers', async () => {
  const provider = await resolvePackageIslandProvider(
    buildFacade(
      `export { LocalButton as "Button", "Local Input" as "Input Name" } from './compiler-output.js';`,
    ),
    ['Button', 'Input Name'],
    resolveOne('./compiler-output.js', ['LocalButton', 'Local Input']),
  );
  expect(provider).toBe(providerId);
});

test('F2: default and identifier names mix in one export statement', async () => {
  const provider = await resolvePackageIslandProvider(
    buildFacade(`export { default as Base, LocalInput as Input } from './compiler-output.js';`),
    ['Base', 'Input'],
    resolveOne('./compiler-output.js', ['default', 'LocalInput']),
  );
  expect(provider).toBe(providerId);
});

test('F3: a star-only façade is not attributed, the named form is', async () => {
  // The provider is proven through the LOCAL binding, so the target exports 'LocalButton'.
  const resolveTarget = resolveOne('./compiler-output.js', ['LocalButton']);
  await expect(
    resolvePackageIslandProvider(
      buildFacade(`export * from './compiler-output.js';`),
      ['Button'],
      resolveTarget,
    ),
  ).resolves.toBeUndefined();
  await expect(
    resolvePackageIslandProvider(
      buildFacade(`export { LocalButton as Button } from './compiler-output.js';`),
      ['Button'],
      resolveTarget,
    ),
  ).resolves.toBe(providerId);
});

test.each([
  `export * as Button from './compiler-output.js';`,
  `import { LocalButton } from './compiler-output.js'; export { LocalButton as Button };`,
])(
  'does not attribute a namespace or local export as a direct constructor forward',
  async (code) => {
    const provider = await resolvePackageIslandProvider(buildFacade(code), ['Button'], () => {
      throw new Error('the facade does not directly forward a binding from this source');
    });
    expect(provider).toBeUndefined();
  },
);

test('attributes an explicitly forwarded default export', async () => {
  const provider = await resolvePackageIslandProvider(
    buildFacade(`export { LocalButton as default } from './compiler-output.js';`),
    ['default'],
    resolveOne('./compiler-output.js', ['LocalButton']),
  );
  expect(provider).toBe(providerId);
});

test('F4: a façade that does not parse rejects instead of resolving', async () => {
  const resolveTarget = resolveOne('./x.js', ['A']);
  // Unterminated string literal: the façade does not parse. The error's message,
  // class and code are deliberately NOT pinned — the contract is "it rejects".
  const attempt = () =>
    resolvePackageIslandProvider(
      buildFacade(`export { A as B } from './x.js`),
      ['B'],
      resolveTarget,
    );
  await expect(attempt()).rejects.toThrow();
  await expect(attempt()).rejects.toBeInstanceOf(Error);
  // Positive control: the same statement with the string closed resolves to the provider.
  await expect(
    resolvePackageIslandProvider(
      buildFacade(`export { A as B } from './x.js';`),
      ['B'],
      resolveTarget,
    ),
  ).resolves.toBe(providerId);
});

test('G1: the façade is parsed through a supported Vite entry, not the deprecated parseAst', () => {
  const source = readFileSync(
    new URL('../src/vite/internal/package-island-provider.ts', import.meta.url),
    'utf8',
  );
  expect(source).toContain('export async function resolvePackageIslandProvider');
  expect(
    source,
    'the deprecated parseAst entry is still imported (vite marks it: use parseSync instead)',
  ).not.toMatch(/\bparseAst\b/);
});

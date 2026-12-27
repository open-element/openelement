/**
 * V1-02 — ONE router module-id comparison rule (`internal/module-id.ts`).
 *
 * Three registries used to carry verbatim private copies of the same
 * `normalizeModuleId` (query strip + separator normalization):
 * `client-asset-manifest.ts`, `internal/element-runtime-chunk.ts` and
 * `internal/island-style-declarations.ts`. This guard pins the shared rule's
 * behavior through ALL THREE consumers — the comparison form is what each
 * registry keys on, so a spelling drift between them must red here — and
 * asserts no fourth private copy reappears.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import { moduleIdentityMatches, resolveIslandModuleId } from '../src/vite/client-asset-manifest.ts';
import { graphNativeModuleId } from '../src/vite/internal/element-runtime-chunk.ts';
import {
  islandStyleDeclarationFor,
  registerIslandStyleDeclaration,
  resetIslandStyleDeclarations,
} from '../src/vite/internal/island-style-declarations.ts';
import { normalizeModuleId } from '../src/vite/internal/module-id.ts';

const styleContext = {};

const ROUTER_SRC = new URL('../src/', import.meta.url);

afterEach(() => {
  resetIslandStyleDeclarations(styleContext);
});

test('the shared rule strips queries and normalizes separators, and nothing else', () => {
  expect(normalizeModuleId('/proj/app/components/card.tsx?v=123')).toEqual(
    '/proj/app/components/card.tsx',
  );
  expect(normalizeModuleId('C:\\proj\\app\\components\\card.tsx')).toEqual(
    'C:/proj/app/components/card.tsx',
  );
  // Duplicate separators collapse (the shared normalizeSeparators contract).
  expect(normalizeModuleId('//proj//app//card.tsx?raw')).toEqual('/proj/app/card.tsx');
  // The rule is a comparison form, not an identity resolver: extensions stay.
  expect(normalizeModuleId('/proj/card.tsx')).toEqual('/proj/card.tsx');
});

test('client asset manifest identity: query and separator spellings match', () => {
  expect(moduleIdentityMatches('/proj/open-callout.ts?v=7', 'open-callout')).toBe(true);
  expect(moduleIdentityMatches('C:\\proj\\open-callout.ts', 'open-callout')).toBe(true);
  expect(moduleIdentityMatches('/proj/open-callout-extra.ts', 'open-callout')).toBe(false);
  // A declared identity (extensionless) resolves an emitted, query-suffixed id.
  const fileByModuleId = new Map([['/proj/isl/card.tsx', 'assets/card.js']]);
  expect(resolveIslandModuleId(fileByModuleId, 'card', 'card')).toEqual('/proj/isl/card.tsx');
});

test('client asset manifest: a resolver-answered id matches its graph spelling exactly', () => {
  const fileByModuleId = new Map([['C:/proj/isl/card.tsx', 'assets/card.js']]);
  // The resolver answers the Windows-spelled id while the emitted graph stores
  // the POSIX spelling: one comparison form keeps them one module.
  expect(
    resolveIslandModuleId(fileByModuleId, 'card', 'card', 'C:\\proj\\isl\\card.tsx?v=2'),
  ).toEqual('C:/proj/isl/card.tsx');
});

test('element runtime chunk identity: resolver id and graph id share one spelling', () => {
  expect(
    graphNativeModuleId('C:\\proj\\element\\runtime.ts?v=1', ['C:/proj/element/runtime.ts']),
  ).toEqual('C:/proj/element/runtime.ts');
  expect(graphNativeModuleId('/proj/a.ts', ['/proj/b.ts'])).toBeUndefined();
});

test('island style declarations: registration and lookup agree across spellings', () => {
  registerIslandStyleDeclaration(styleContext, {
    tagName: 'open-card',
    root: 'light',
    moduleId: '\\proj\\app\\components\\card.tsx?v=9',
    filePath: 'components/card.tsx',
    islandsDir: '/proj/app',
    specifiers: ['./card.css'],
  });
  // Same file, forward slashes, no query.
  const found = islandStyleDeclarationFor(styleContext, '/proj/app/components/card.tsx');
  expect(found?.tagName).toEqual('open-card');
  // The stored record keeps the canonical module-id spelling.
  expect(found?.moduleId).toEqual('/proj/app/components/card.tsx');
});

test('no fourth private module-id normalizer exists in the Router sources', async () => {
  const files = (await readdir(ROUTER_SRC, { recursive: true }))
    .filter((entry) => entry.endsWith('.ts'))
    .map((entry) => join(fileURLToPath(ROUTER_SRC), entry));
  const owner = fileURLToPath(new URL('../src/vite/internal/module-id.ts', import.meta.url));
  const offenders: string[] = [];
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    // The verbatim rule body: normalizeSeparators(... split('?', 1)[0] ...).
    if (/normalizeSeparators\([^)]*\.split\('\?', 1\)\[0\]/u.test(source) && file !== owner) {
      offenders.push(file);
    }
    // A second `function normalizeModuleId`/`const normalizeModuleId =` outside
    // the owner is the same second truth under the old name.
    if (
      file !== owner &&
      /(?:function\s+normalizeModuleId\b|const\s+normalizeModuleId\s*=)/u.test(source)
    ) {
      offenders.push(file);
    }
  }
  expect(offenders).toEqual([]);
});

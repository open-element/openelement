/**
 * DUP-06 — the island sidecar read and the foreign-tag scan run through the ONE
 * scan pass, with the module's REAL identity.
 *
 * The defect: the foreign-tag scanner asked the module-level analyzer twice per
 * module (defined + used tags) under a fake file name (`foreign-tag-module.tsx`),
 * and `readIslandConfig` parsed its own AST under a fake name (`island-module.tsx`)
 * at every call site. Both defeated every per-file cache in a pass: the same
 * island module was analyzed and parsed once per calling stage, and the fake
 * names meant the compiler project could never share the facts with the route
 * scan/walks that had already read the module.
 *
 * This suite pins the consumer form:
 * - one module -> ONE semantic analysis, answered through the pass with the
 *   module's real path, and the used/defined sets come from that one answer;
 * - the island sidecar's AST comes from the pass's parse memo: the island scan
 *   and the declared-tag reader share ONE parse per module per pass;
 * - the previous answers are byte-identical to the local-parse path (the memo
 *   removes work, never an answer).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { createDirectScanSources } from '../src/vite/internal/scan-module-sources.ts';
import { createScanPass } from '../src/vite/internal/scan-pass.ts';
import { scanIslandMeta } from '../src/vite/internal/ssg/island-scanner.ts';
import { readIslandConfig } from '../src/vite/internal/ssg/island-sidecar-config.ts';
import { scanForeignTags } from '../src/vite/internal/ssg/foreign-tag-scanner.ts';
import {
  readComponentDeclaration,
  readPageLocalGeneratedSite,
  sidecarSourceFile,
} from '../src/vite/internal/component-declaration.ts';

const root = mkdtempSync(join(tmpdir(), 'oe-dup06-'));
const islandsRoot = join(root, 'app/islands');
const routesDir = join(root, 'app/routes');
const islandFile = join(islandsRoot, 'my-island.tsx');
const routeFile = join(routesDir, 'index.tsx');

const ISLAND_SOURCE = [
  "import { defineIslandConfig } from '@openelement/router';",
  'export const openElement = defineIslandConfig({ tag: "my-island", root: "shadow" });',
  'export default function MyIsland() {',
  '  return <div><sl-button /></div>;',
  '}',
  '',
].join('\n');

const PAGE_SOURCE = [
  "import { definePage } from '@openelement/router';",
  'export default definePage({',
  '  render() { return <main><md-switch /></main>; },',
  '});',
  '',
].join('\n');

for (const [file, source] of [
  [islandFile, ISLAND_SOURCE],
  [routeFile, PAGE_SOURCE],
] as const) {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, source, 'utf8');
}

afterAll(() => rmSync(root, { recursive: true, force: true }));

test('the foreign-tag scan asks ONCE per module through the pass, under the REAL path', async () => {
  const pass = createScanPass(createDirectScanSources());
  const requests: string[] = [];
  const result = await scanForeignTags({
    routesDir,
    islandsDir: islandsRoot,
    routeFiles: ['index.tsx'],
    islandFiles: ['my-island.tsx'],
    knownTags: new Set(['index-page', 'my-island']),
    sources: {
      // Route the analysis through the pass, but count at the pass's own
      // analyzer boundary: one analysis per module, never two.
      analyzeRouterModule(source, file) {
        requests.push(file);
        return pass.analyzeRouterModule(source, file);
      },
    },
  });
  expect(result.foreignTags).toEqual(['md-switch', 'sl-button']);
  expect(result.unreadable).toEqual([]);
  // Used AND defined tags came from ONE analysis of each module, keyed by the
  // module's own path — the fake `foreign-tag-module.tsx` identity is gone.
  expect(requests.sort()).toEqual([islandFile, routeFile].sort());
  expect(pass.stats.analyses).toBe(2);
  expect(requests).not.toContain('foreign-tag-module.tsx');
});

test('page-local discovery parses only possible sidecars and reuses the pass snapshot', () => {
  const pass = createScanPass(createDirectScanSources());
  expect(readPageLocalGeneratedSite(PAGE_SOURCE, routeFile, pass)).toBeUndefined();
  expect(pass.stats.parses).toBe(0);

  expect(readPageLocalGeneratedSite(ISLAND_SOURCE, islandFile, pass)).toEqual({
    tagName: 'my-island',
    root: 'shadow',
  });
  expect(pass.stats.parses).toBe(1);

  const invalid = ISLAND_SOURCE.replace('root: "shadow"', 'styles: getStyles()');
  expect(readPageLocalGeneratedSite(invalid, islandFile, pass)).toBeUndefined();
  expect(pass.stats.parses).toBe(2);
  expect(readComponentDeclaration(invalid, undefined, islandFile, pass).kind).toBe('invalid');
  expect(pass.stats.parses).toBe(2);
});

test('the island sidecar AST comes from the pass parse memo: ONE parse across stages', async () => {
  const pass = createScanPass(createDirectScanSources());
  // Stage 1: the island metadata scan parses the sidecar through the pass.
  const meta = await scanIslandMeta(islandsRoot, ['my-island.tsx'], root, undefined, pass);
  expect(meta['my-island']?.tag).toBe('my-island');
  const parsesAfterIslandScan = pass.stats.parses;
  expect(parsesAfterIslandScan).toBe(1);
  // Stage 2: the declared-tag reader asks for the same module in the same pass
  // — a memo hit, no second AST.
  const reading = readComponentDeclaration(ISLAND_SOURCE, undefined, islandFile, pass);
  expect(reading.kind).toBe('declared');
  expect(pass.stats.parses).toBe(parsesAfterIslandScan);
  expect(pass.stats.hits).toBeGreaterThan(0);
});

test('the shared AST answers exactly what a local parse answered', () => {
  const pass = createScanPass(createDirectScanSources());
  const shared = sidecarSourceFile(ISLAND_SOURCE, islandFile, pass);
  expect(readIslandConfig(ISLAND_SOURCE, shared)).toEqual(readIslandConfig(ISLAND_SOURCE));
  expect(readComponentDeclaration(ISLAND_SOURCE, 'fallback-tag', islandFile, pass)).toEqual(
    readComponentDeclaration(ISLAND_SOURCE, 'fallback-tag'),
  );
  // The AST is the source's own tree: the reader answered from the module the
  // pass parsed, under the module's real path.
  expect(shared.fileName).toBe(islandFile);
});

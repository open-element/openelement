/**
 * @openelement/router — M10-P1 browser-entry module-graph evidence.
 *
 * The HISTORICAL claim under test (plan §12a, ADR-0174 scope) was: **no
 * production browser entry LOADS the generic Part Program executor**. Alpha17
 * deleted that executor, so the executor-entry table RETIRED empty on
 * 2026-12-08 (audit RK-01): a denylist of deleted modules can never match, and
 * its `MET` was vacuous. The artifact keeps the table/digest as a fail-closed
 * revision marker (a pre-retirement artifact is UNPROVEN `gate-list-drift`,
 * never MET). What still gates is the structural integrity chain plus the live
 * Hono-absence predicate.
 *
 *   T1  generated island built through the real Router CLI. The graph is
 *       normalized, includes its style asset, and meets the structural checks.
 *   T2  direct Vite build of the generated-element shell + neutral primitives
 *       (write:false) → MET; report categories still listed.
 *   T3  the retired executor-entry table names nothing: a forged retired id is
 *       inert (no violation, no residue) and the checker stays MET.
 *   T4  exact identity: a `node_modules/probe/facade-host.ts` copy is not a
 *       classified element module (no suffix matching).
 *   T5  forged artifacts derived from T1/T2 (missing/malformed/incomplete/
 *       absolute/dangling/unreachable/self-inconsistent/pre-retirement table)
 *       → checker UNPROVEN exit 2; a forged "green" summary cannot hide a
 *       loaded violation.
 *   T6  observer purity: chunk file names, module ids, imports/dynamicImports
 *       and chunk code sha256 are identical with and without the plugin.
 *   T7  determinism: two plugin builds produce byte-identical artifacts.
 *
 * Fixtures are programmatic temp directories at the repo root (`.tmp-*`,
 * Git-ignored). They live INSIDE the workspace so the real router build finds
 * the same `pnpm-workspace.yaml` anchor and every emitted id normalizes to a
 * workspace-relative spelling — the artifact must never carry a machine path.
 */

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { expect, test, afterAll } from 'vitest';
import { browserEntryGraphPlugin } from '../src/vite/internal/browser-entry-graph.ts';
import {
  EXECUTOR_ENTRY_RELATIVE_MODULES,
  STYLE_ASSET_VIRTUAL_MODULE_PREFIX,
  browserEntryGraphGateListDigest,
  deriveBrowserEntryGraphHonoReport,
  deriveBrowserEntryGraphSummary,
  evaluateBrowserEntryGraphArtifact,
  executorEntryModuleIds,
  isExecutorEntryGateListDead,
  isNormalizedBrowserEntryGraphModuleId,
  type BrowserEntryGraphArtifact,
} from '../src/vite/internal/browser-entry-graph-artifact.ts';
import {
  GRAPH_ASSET,
  ISLAND_HELPER,
  PAGE_SOURCE,
  REPO_ROOT,
  SHELL_ENTRY,
  directPluginOptions,
  islandSource,
  linkRouterPackages,
  makeDirectFixture,
  makeRouterFixture,
  makeTempRoot,
  readGraphArtifact,
  runChecker,
  runDirectBuild,
  runRouterBuild,
  teardownSuite,
  writeFixtureFile,
} from './browser-entry-graph-testlib.ts';
import type { RealEvidence } from './browser-entry-graph-testlib.ts';

afterAll(teardownSuite);

let evidence: RealEvidence | undefined;

test('T1 real router CLI build emits a normalized, MET browser-entry graph', async () => {
  const root = await makeRouterFixture();
  const build = await runRouterBuild(root);
  expect(build.code, build.output).toBe(0);

  const artifactPath = join(root, 'dist', 'client', GRAPH_ASSET);
  expect(existsSync(artifactPath), `artifact missing; build output:\n${build.output}`).toBe(true);
  const source = await readFile(artifactPath, 'utf8');
  expect(source.endsWith('\n')).toBe(true);

  // No machine paths, no fixture roots, no secrets-shaped spellings.
  expect(source).not.toContain(REPO_ROOT);
  expect(source).not.toContain('/Users/');
  expect(source).not.toContain('/private/');
  expect(source).not.toContain('file://');

  const artifact = readGraphArtifact(source, 'T1');
  expect(artifact.app.root.startsWith('.tmp-browser-entry-graph-')).toBe(true);
  expect(artifact.app.outDir).toBe('dist/client');
  expect(artifact.app.base).toBe('/');
  expect(artifact.element.packageRoot).toBe('packages/element');
  expect(artifact.entry.moduleId).toBe('\0virtual:open-client-entry');
  expect(artifact.entry.chunkFile).toBe('islands/client.js');
  expect(artifact.islands).toHaveLength(1);
  expect(artifact.islands[0]!.tag).toBe('probe-counter');
  expect(artifact.islands[0]!.moduleId).toMatch(
    /\.tmp-browser-entry-graph-[^/]+\/app\/islands\/probe-counter\.tsx$/u,
  );
  expect(artifact.islands[0]!.chunkFile).toMatch(/^islands\/island-probe-counter/u);
  expect(artifact.parsedModuleIds.length).toBeGreaterThan(0);
  // The executor-entry predicate RETIRED empty (audit RK-01): every artifact
  // written at/after the retirement carries the empty table and its digest.
  expect(artifact.predicate.executorEntry).toEqual([]);
  expect(artifact.predicate.loadedViolations).toEqual([]);
  expect(artifact.predicate.gateListDigest).toBe(browserEntryGraphGateListDigest());

  // Every module id in the artifact is normalized (no raw absolute ids).
  for (const chunk of artifact.chunks) {
    for (const moduleRecord of chunk.modules) {
      expect(isNormalizedBrowserEntryGraphModuleId(moduleRecord.id), moduleRecord.id).toBe(true);
      expect(moduleRecord.renderedLength).toBeGreaterThanOrEqual(0);
    }
  }
  // Tree-shaken modules may be listed with renderedLength 0, but the emitted
  // graph the browser downloads must have a rendered floor.
  expect(
    artifact.chunks.some((chunk) => chunk.modules.some((module) => module.renderedLength > 0)),
  ).toBe(true);
  // The document's activation edge is explicit evidence, and imports made
  // by the island after interaction retain their actual Vite dynamic edges.
  const island = artifact.islands.find(({ tag }) => tag === 'probe-counter')!;
  expect(island.activationChunkFile).toBe(island.chunkFile);
  const islandChunk = artifact.chunks.find(({ file }) => file === island.chunkFile)!;
  const lazyChunk = artifact.chunks.find(({ modules }) =>
    modules.some(({ id }) => id.endsWith('app/utils/probe-lazy.ts')),
  );
  expect(lazyChunk).toBeDefined();
  expect(islandChunk.dynamicImports).toContain(lazyChunk!.file);

  // B1 privacy: the style-asset graph id is base64url of the sheet's ABSOLUTE
  // path in the bundler. The artifact must carry the decoded, workspace-anchored
  // spelling — never the opaque id and never the machine path.
  const allArtifactIds = [
    ...artifact.parsedModuleIds,
    ...artifact.chunks.flatMap((chunk) => chunk.modules.map((module) => module.id)),
    ...artifact.chunks.map((chunk) => chunk.facadeModuleId ?? ''),
  ];
  const styleAssetIds = allArtifactIds.filter((id) =>
    id.startsWith(STYLE_ASSET_VIRTUAL_MODULE_PREFIX),
  );
  expect(styleAssetIds.length, 'the fixture must exercise a real style-asset edge').toBeGreaterThan(
    0,
  );
  for (const id of styleAssetIds) {
    expect(id).toMatch(
      /^\0oe-style-asset:file:\.tmp-browser-entry-graph-[^/]+\/app\/islands\/probe-counter\.css$/u,
    );
  }
  for (const id of allArtifactIds) {
    expect(id).not.toContain('/Users/');
    expect(id).not.toContain(REPO_ROOT);
  }

  const evaluation = evaluateBrowserEntryGraphArtifact(artifact);
  expect(evaluation.verdict, JSON.stringify(evaluation.violations, null, 2)).toBe('MET');
  expect(evaluation.violations).toEqual([]);

  const checked = await runChecker([relative(REPO_ROOT, artifactPath)]);
  expect(checked.code, checked.stderr).toBe(0);
  expect(checked.stdout).toContain('MET');
  evidence = { t1: artifact };
  checkCyclicAttribution(structuredClone(artifact));
});

// Hono attribution must agree through every edge type, including cycles. The
// executor-entry half of the old attribution probe retired with its table
// (RK-01); the summary it feeds is pinned empty below.
function checkCyclicAttribution(graph: BrowserEntryGraphArtifact) {
  const island = graph.islands[0]!;
  const root = graph.chunks.find((chunk) => chunk.file === island.chunkFile)!;
  const hono = 'pkg:hono/index.js';
  const file = 'probe-cycle.js';
  graph.parsedModuleIds.push(hono);
  const modules = [{ id: hono, renderedLength: 0 }];
  graph.chunks.push({
    ...root,
    isEntry: false,
    facadeModuleId: null,
    file,
    modules,
    imports: [root.file],
    dynamicImports: [],
    implicitlyLoadedBefore: [],
  });
  for (const edge of ['imports', 'dynamicImports', 'implicitlyLoadedBefore'] as const) {
    root[edge].push(file);
    for (const renderedLength of [0, 1]) {
      for (const module of modules) module.renderedLength = renderedLength;
      const summary = deriveBrowserEntryGraphSummary(graph);
      const report = deriveBrowserEntryGraphHonoReport(graph);
      const expected = (moduleId: string) =>
        renderedLength ? [{ moduleId, chunkFile: file, islands: [island.tag] }] : [];
      // The retired executor-entry summary can never produce a violation or a
      // residue, whatever the graph edges say.
      expect(summary.loadedViolations).toEqual([]);
      expect(summary.parsedOnlyExecutorResidues).toEqual([]);
      expect(report.loadedViolations).toEqual(expected(hono));
      expect(report.parsedOnlyResidues.includes(hono)).toBe(!renderedLength);
      graph.chunks.reverse();
    }
    root[edge].pop();
  }
}

test('T2 real Vite build of the generated shell + neutral primitives is MET', async () => {
  const root = await makeDirectFixture('shell-met', SHELL_ENTRY);
  const build = await runDirectBuild({ root, plugin: true });
  const source = build.assets.get(GRAPH_ASSET);
  expect(source, 'the observer must emit its asset in a write:false build').toBeDefined();
  expect(source).not.toContain(REPO_ROOT);

  const artifact = readGraphArtifact(source!, 'T2');
  expect(artifact.entry.chunkFile).toBe('islands/client.js');
  expect(artifact.islands).toEqual([]);
  expect(artifact.element.packageRoot).toBe('packages/element');

  const evaluation = evaluateBrowserEntryGraphArtifact(artifact);
  expect(evaluation.verdict, JSON.stringify(evaluation, null, 2)).toBe('MET');
  expect(evaluation.violations).toEqual([]);
  // The report still shows what the sanctioned leaf path imports.
  expect(evaluation.diagnostics.leafSurface).toContain(
    'packages/element/src/internal/compiled/runtime/recipe.ts',
  );
  expect(evaluation.loadedModuleCount).toBeGreaterThan(0);

  if (evidence !== undefined) {
    evidence.t2 = source!;
  }
});

test('T2b an SSR-only (hydrate:none) island is not an island-attribution input', async () => {
  // A `hydrate: 'none'` island has NO module in the emitted client bundle by
  // design: the generated entry emits no import for it. Feeding it to the
  // island-attribution pass asked the writer to resolve a module that cannot
  // exist there, and the writer's fail-closed contract turned the WHOLE
  // artifact incomplete (`island-chunk-unresolved` / `module-not-in-chunk`),
  // which the checker reports as UNPROVEN rather than a verdict. The build's
  // own `strategy !== 'none'` filter keeps that artifact complete while the
  // writer keeps refusing a genuinely absent island (next test).
  const root = await makeTempRoot();
  await writeFixtureFile(
    join(root, 'package.json'),
    JSON.stringify({ name: 'oe-browser-graph-ssr-only', private: true, type: 'module' }),
  );
  await writeFixtureFile(
    join(root, 'vite.config.ts'),
    [
      "import { openElement } from '@openelement/router/vite';",
      "import { defineConfig } from 'vite';",
      '',
      "export default defineConfig({ base: '/', plugins: [...openElement({ layout: false })] });",
      '',
    ].join('\n'),
  );
  await writeFixtureFile(
    join(root, 'app', 'islands', 'probe-counter.tsx'),
    islandSource('none', true, true),
  );
  await writeFixtureFile(join(root, 'app', 'islands', 'probe-helper.ts'), ISLAND_HELPER);
  await writeFixtureFile(
    join(root, 'app', 'islands', 'probe-counter.css'),
    ':host { display: inline-block; }\n',
  );
  // The route is the same page as T1; only the island's strategy differs.
  await writeFixtureFile(join(root, 'app', 'routes', 'index.tsx'), PAGE_SOURCE);
  await linkRouterPackages(root);

  const build = await runRouterBuild(root);
  expect(build.code, build.output).toBe(0);
  const artifactPath = join(root, 'dist', 'client', GRAPH_ASSET);
  expect(existsSync(artifactPath), `artifact missing; build output:\n${build.output}`).toBe(true);
  const artifact = JSON.parse(await readFile(artifactPath, 'utf8')) as BrowserEntryGraphArtifact;

  // The capture completed and the SSR-only island is absent from the island
  // list — not present-with-a-missing-chunk.
  expect(artifact.status, JSON.stringify(artifact, null, 2)).toBe('complete');
  expect(artifact.islands).toEqual([]);
  // A complete capture is a verdict, not UNPROVEN, at the checker boundary.
  const evaluation = evaluateBrowserEntryGraphArtifact(artifact);
  expect(evaluation.reason, evaluation.detail ?? 'no detail').toBeNull();
  expect(evaluation.islandCount).toBe(0);
});

test('T2c the writer still fails closed on a strategy-resolved island with no emitted module', () => {
  // The complement of T2b: the build-side filter must not weaken the writer.
  // An island the build DOES feed (strategy !== 'none') whose resolved module
  // the emitted bundle does not carry is a broken capture, not a category
  // error — the artifact must stay `incomplete` / `island-chunk-unresolved`.
  // The id is a real workspace-relative spelling that simply is not in the
  // bundle, so it normalizes and reaches the chunk-attribution check.
  const missingModuleId = 'www/app/islands/probe-absent.ts';
  const specifier = './app/islands/probe-absent.ts';
  const plugin = browserEntryGraphPlugin({
    ...directPluginOptions(join(REPO_ROOT, 'www')),
    islands: [{ tag: 'probe-absent', specifier, strategy: 'load' }],
    islandModuleIds: new Map([[specifier, missingModuleId]]),
  });
  const emitted: Array<{ fileName: string; source: string }> = [];
  const context = {
    emitFile: (asset: { fileName: string; source: string }) => emitted.push(asset),
    getModuleInfo: (id: string) => ({ id }),
  };
  (
    plugin.generateBundle as unknown as (this: unknown, options: object, bundle: object) => void
  ).call(
    context,
    {},
    {
      'islands/client.js': {
        type: 'chunk',
        fileName: 'islands/client.js',
        isEntry: true,
        isDynamicEntry: false,
        facadeModuleId: '\0virtual:open-client-entry',
        imports: [],
        dynamicImports: [],
        implicitlyLoadedBefore: [],
        modules: { '\0virtual:open-client-entry': { renderedLength: 10 } },
      },
    },
  );
  expect(emitted).toHaveLength(1);
  const artifact = JSON.parse(emitted[0]!.source) as {
    status: string;
    reason: string;
    diagnostics: string[];
  };
  expect(artifact.status).toBe('incomplete');
  expect(artifact.reason).toBe('island-chunk-unresolved');
  expect(artifact.diagnostics).toEqual(['module-not-in-chunk']);
  expect(evaluateBrowserEntryGraphArtifact(artifact).verdict).toBe('UNPROVEN');
});

test('T3 the retired executor-entry table names nothing: a forged retired id is inert', async () => {
  // RK-01: the table RETIRED empty because the generic executor it named was
  // deleted in Alpha17. A module carrying one of the old ids is an ordinary
  // unclassified module now — it can never be a violation or a residue, and the
  // checker must not report one (that would re-create the vacuous gate).
  expect(EXECUTOR_ENTRY_RELATIVE_MODULES).toEqual([]);
  const retiredId = 'packages/element/src/internal/compiled/runtime-program.ts';
  const root = await makeDirectFixture('retired-table', SHELL_ENTRY);
  const build = await runDirectBuild({ root, plugin: true });
  const artifact = readGraphArtifact(build.assets.get(GRAPH_ASSET)!, 'T3');
  expect(artifact.predicate.executorEntry).toEqual([]);

  // Forge the retired id into BOTH the parse capture and a rendered chunk: even
  // a "loaded" retired id must stay inert, because the predicate that would
  // have named it no longer exists.
  const entryChunk = artifact.chunks.find((chunk) => chunk.file === artifact.entry.chunkFile)!;
  entryChunk.modules.push({ id: retiredId, renderedLength: 12 });
  artifact.parsedModuleIds.push(retiredId);
  Object.assign(artifact.predicate, deriveBrowserEntryGraphSummary(artifact));
  const evaluation = evaluateBrowserEntryGraphArtifact(artifact);
  expect(evaluation.verdict, JSON.stringify(evaluation, null, 2)).toBe('MET');
  expect(evaluation.violations).toEqual([]);
  expect(evaluation.parsedOnlyExecutorResidues).toEqual([]);

  const artifactPath = join(root, 'retired-id.json');
  await writeFile(artifactPath, JSON.stringify(artifact), 'utf8');
  const checked = await runChecker([relative(REPO_ROOT, artifactPath)]);
  expect(checked.code, checked.stderr).toBe(0);
  expect(checked.stdout).toContain('MET');
});

test('T4 exact identity: a foreign same-named module is not the element executor entry', async () => {
  const root = await makeDirectFixture(
    'foreign-identity',
    [
      "import { createGeneratedElementClass } from '@openelement/element/internal/compiled/generated-element/shell';",
      "import { convertToAttribute } from '../node_modules/probe/facade-host.ts';",
      'globalThis.__oeBrowserGraphProbe = [typeof createGeneratedElementClass, convertToAttribute];',
      '',
    ].join('\n'),
  );
  await writeFixtureFile(
    join(root, 'node_modules', 'probe', 'facade-host.ts'),
    ['export function convertToAttribute(): string {', "  return 'foreign';", '}', ''].join('\n'),
  );
  const build = await runDirectBuild({ root, plugin: true });
  const source = build.assets.get(GRAPH_ASSET);
  expect(source).toBeDefined();
  const artifact = readGraphArtifact(source!, 'T4');

  const foreignId = 'node_modules/probe/facade-host.ts';
  const loadedIds = artifact.chunks.flatMap((chunk) => chunk.modules.map((module) => module.id));
  expect(loadedIds).toContain(foreignId);

  const evaluation = evaluateBrowserEntryGraphArtifact(artifact);
  expect(evaluation.verdict, JSON.stringify(evaluation, null, 2)).toBe('MET');
  expect(evaluation.violations).toEqual([]);
  const reported = [
    ...evaluation.diagnostics.executorSupport,
    ...evaluation.diagnostics.serverPrivate,
    ...evaluation.diagnostics.authoring,
    ...evaluation.diagnostics.leafSurface,
  ];
  expect(reported).not.toContain(foreignId);
  // RK-01: the exact-identity executor table retired empty, so no module (real
  // or foreign) can be classified as an executor entry any more.
  expect(EXECUTOR_ENTRY_RELATIVE_MODULES).toEqual([]);
});

test('T5 forged/derived artifacts fail closed: UNPROVEN exit 2, never a green claim', async () => {
  expect(evidence?.t1, 'T1 real artifact is required').toBeDefined();
  expect(evidence?.t2, 'T2 real artifact is required').toBeDefined();
  const realEvidence = evidence!;
  const forgedDir = await makeTempRoot();
  const t2Source = realEvidence.t2!;

  const cloneT1 = () => structuredClone(realEvidence.t1) as unknown as Record<string, unknown>;
  const cloneT2 = () => JSON.parse(t2Source) as Record<string, unknown>;
  const writeForged = async (name: string, value: unknown): Promise<string> => {
    const path = join(forgedDir, `${name}.json`);
    await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    return relative(REPO_ROOT, path);
  };

  // Put one rendered Hono module in a real island chunk. The retired
  // executor-entry predicate cannot produce a VIOLATED state any more (RK-01);
  // the live VIOLATED direction is the Hono-absence predicate.
  const honoModuleId = 'node_modules/hono/dist/index.js';
  const violationProbe = structuredClone(realEvidence.t1);
  const island = violationProbe.islands[0]!;
  const islandChunk = violationProbe.chunks.find((chunk) => chunk.file === island.chunkFile)!;
  islandChunk.modules.push({ id: honoModuleId, renderedLength: 1 });
  if (!violationProbe.parsedModuleIds.includes(honoModuleId)) {
    violationProbe.parsedModuleIds.push(honoModuleId);
  }
  Object.assign(violationProbe.predicate, deriveBrowserEntryGraphSummary(violationProbe));
  // The retired predicate's stored summary stays empty; the verdict is derived
  // from the chunk facts at evaluation time.
  expect(violationProbe.predicate.loadedViolations).toEqual([]);
  expect(deriveBrowserEntryGraphHonoReport(violationProbe).loadedViolations).toEqual([
    { moduleId: honoModuleId, chunkFile: island.chunkFile, islands: [island.tag] },
  ]);
  const violationPath = await writeForged('loaded-hono', violationProbe);
  const cloneViolation = () =>
    structuredClone(violationProbe) as unknown as Record<string, unknown>;

  // 1. Incomplete capture.
  const incomplete = cloneT1();
  incomplete.status = 'incomplete';
  incomplete.reason = 'module-parsed-empty';
  incomplete.diagnostics = ['module-parsed-empty'];
  // 2. Malformed JSON.
  const malformedPath = join(forgedDir, 'malformed.json');
  await writeFile(malformedPath, '{"schemaVersion":1,', 'utf8');
  // 3. Missing file.
  const missingPath = relative(REPO_ROOT, join(forgedDir, 'does-not-exist.json'));
  // 4. Absolute module id.
  const absolute = cloneT1();
  (absolute.chunks as Array<{ modules: Array<{ id: string }> }>)[0]!.modules[0]!.id =
    '/abs/machine/path.ts';
  // 5. Missing entry chunk.
  const noEntryChunk = cloneT1();
  (noEntryChunk.entry as { chunkFile: string }).chunkFile = 'islands/not-emitted.js';
  // 6. Dangling chunk edge.
  const dangling = cloneT1();
  (dangling.chunks as Array<{ isEntry: boolean; imports: string[] }>).find(
    (chunk) => chunk.isEntry,
  )!.imports = ['islands/not-emitted.js'];
  // 7. Entry module absent from the parse capture.
  const unparsedEntry = cloneT1();
  const entryModuleId = (unparsedEntry.entry as { moduleId: string }).moduleId;
  unparsedEntry.parsedModuleIds = (unparsedEntry.parsedModuleIds as string[]).filter(
    (id) => id !== entryModuleId,
  );
  // 8. Empty chunk list.
  const emptyChunks = cloneT1();
  emptyChunks.chunks = [];
  // 9. A loaded violation hidden behind an unreachable chunk (forged green):
  // the Hono module is rendered into a chunk no document or activation root can
  // reach, so the artifact cannot carry the claim.
  const hiddenViolation = structuredClone(violationProbe);
  const hiddenChunk = hiddenViolation.chunks.find(({ modules }) =>
    modules.some(({ id }) => id.endsWith('app/utils/probe-lazy.ts')),
  )!;
  for (const chunk of hiddenViolation.chunks) {
    chunk.modules = chunk.modules.filter(({ id }) => id !== honoModuleId);
    chunk.dynamicImports = chunk.dynamicImports.filter((file) => file !== hiddenChunk.file);
  }
  hiddenChunk.modules.push({ id: honoModuleId, renderedLength: 17 });
  Object.assign(hiddenViolation.predicate, deriveBrowserEntryGraphSummary(hiddenViolation));
  expect(hiddenViolation.predicate.loadedViolations).toEqual([]);
  // 10. A stale artifact written against the pre-retirement executor table:
  // the four deleted ids and the old digest. The retired predicate must refuse
  // to judge it (UNPROVEN `gate-list-drift`), never read it as MET.
  const drifted = cloneT1();
  (drifted.predicate as { gateListDigest: string }).gateListDigest =
    'sha256:db632836f1e28bbfd8f4b5c876bb4d8c1eceffe4ccdd25a90bff44c8548631b2';
  (drifted.predicate as { executorEntry: string[] }).executorEntry = [
    'packages/element/src/internal/compiled/runtime-program.ts',
    'packages/element/src/internal/compiled/runtime/fresh-dom.ts',
    'packages/element/src/internal/compiled/runtime/hydrate.ts',
    'packages/element/src/internal/compiled/runtime/program-kernel.ts',
  ];
  // 11. Self-inconsistent summary (forged green): the chunk facts load no
  // authoring module, so a summary that claims one must be caught rather than
  // reported as MET.
  const hiddenViolationSummary = cloneViolation();
  (
    hiddenViolationSummary.predicate as { diagnostics: { authoring: string[] } }
  ).diagnostics.authoring = ['packages/element/src/index.ts'];
  // 12. The bundler's opaque style-asset id (base64url of an absolute path)
  // must never be accepted as an artifact id: it is a machine-path carrier.
  const opaqueStyleId = `\0oe-style-asset:${Buffer.from(
    join(REPO_ROOT, 'packages', 'ui', 'src', 'open-button.css'),
    'utf8',
  )
    .toString('base64url')
    .replace(/=+$/u, '')}.js`;
  const opaqueStyle = cloneT2();
  (
    opaqueStyle.chunks as Array<{ modules: Array<{ id: string; renderedLength: number }> }>
  )[0]!.modules.push({ id: opaqueStyleId, renderedLength: 10 });
  // 13. A non-canonical spelling of the loaded Hono id must not evade the
  // package-identity predicate.
  const nonCanonicalGate = cloneViolation();
  const nonCanonicalSpelling = honoModuleId.replace('node_modules/', 'node_modules//');
  for (const chunk of nonCanonicalGate.chunks as Array<{
    modules: Array<{ id: string; renderedLength: number }>;
  }>) {
    for (const moduleRecord of chunk.modules) {
      if (moduleRecord.id === honoModuleId) moduleRecord.id = nonCanonicalSpelling;
    }
  }
  // 14. An unknown `\0` scheme (possible machine-path carrier) is malformed.
  const unknownVirtual = cloneT2();
  (
    unknownVirtual.chunks as Array<{ modules: Array<{ id: string; renderedLength: number }> }>
  )[0]!.modules.push({ id: '\0oe-compiled:L1VzZXJzL2Fic29sdXRl', renderedLength: 5 });
  // 15. A module id in two chunks (ambiguous loaded-set membership).
  const duplicateModule = cloneT1();
  const chunksOfDuplicate = duplicateModule.chunks as Array<{
    modules: Array<{ id: string; renderedLength: number }>;
  }>;
  const firstModule = chunksOfDuplicate[0]!.modules[0]!;
  chunksOfDuplicate[1]!.modules.push({ ...firstModule, renderedLength: 0 });

  const cases: Array<[name: string, path: string, expected: string]> = [
    ['missing artifact', missingPath, 'artifact-missing'],
    ['malformed JSON', relative(REPO_ROOT, malformedPath), 'artifact-not-json'],
    ['incomplete capture', await writeForged('incomplete', incomplete), 'artifact-incomplete'],
    ['absolute module id', await writeForged('absolute-id', absolute), 'malformed-artifact'],
    [
      'missing entry chunk',
      await writeForged('no-entry-chunk', noEntryChunk),
      'entry-chunk-missing',
    ],
    ['dangling chunk edge', await writeForged('dangling', dangling), 'chunk-reference-dangling'],
    ['entry not parsed', await writeForged('entry-not-parsed', unparsedEntry), 'entry-not-parsed'],
    ['empty chunk list', await writeForged('empty-chunks', emptyChunks), 'malformed-artifact'],
    [
      'unreachable hidden violation',
      await writeForged('hidden-violation', hiddenViolation),
      'chunk-unreachable',
    ],
    ['pre-retirement executor table', await writeForged('gate-drift', drifted), 'gate-list-drift'],
    [
      'hidden violation summary',
      await writeForged('hidden-violation-summary', hiddenViolationSummary),
      'predicate-summary-mismatch',
    ],
    [
      'duplicate module chunk',
      await writeForged('duplicate-module', duplicateModule),
      'module-chunk-ambiguous',
    ],
    [
      'non-canonical gate spelling',
      await writeForged('non-canonical-gate', nonCanonicalGate),
      'malformed-artifact',
    ],
    [
      'unknown virtual scheme',
      await writeForged('unknown-virtual', unknownVirtual),
      'malformed-artifact',
    ],
  ];

  for (const [label, artifactPath, expectedReason] of cases) {
    // The UNPROVEN semantics (verdict + stable reason) are read from the
    // `--json` machine channel; no human mode puts them on stdout.
    const checked = await runChecker(['--json', artifactPath]);
    expect(checked.code, `${label}: ${checked.stdout}${checked.stderr}`).toBe(2);
    const report = JSON.parse(checked.stdout) as {
      exitCode: number;
      artifacts: Array<{ verdict: string; reason: string | null }>;
      summary: { met: number; violated: number; unproven: number };
    };
    expect(report.exitCode, label).toBe(2);
    expect(report.summary, label).toEqual({ met: 0, violated: 0, unproven: 1 });
    expect(report.artifacts, label).toHaveLength(1);
    expect(report.artifacts[0]!.verdict, label).toBe('UNPROVEN');
    expect(report.artifacts[0]!.reason, label).toBe(expectedReason);
  }

  // The opaque style-asset id must not leak the machine path it encodes,
  // through either the artifact or the checker output. `--json` echoes the
  // full evaluation, so a leak there would surface; stderr is checked too.
  const opaqueCheck = await runChecker([
    '--json',
    await writeForged('opaque-style-id-check', opaqueStyle),
  ]);
  expect(opaqueCheck.code).toBe(2);
  expect(opaqueCheck.stdout).not.toContain('/Users/');
  expect(opaqueCheck.stdout).not.toContain(REPO_ROOT);
  expect(opaqueCheck.stderr).not.toContain('/Users/');
  expect(opaqueCheck.stderr).not.toContain(REPO_ROOT);

  // Check the real positive and the derived negative through the CLI.
  const t2Path = join(forgedDir, 'real-t2.json');
  await writeFile(t2Path, t2Source, 'utf8');
  const met = await runChecker([relative(REPO_ROOT, t2Path)]);
  expect(met.code, met.stderr).toBe(0);
  // A passing run's stdout is exactly one summary line.
  expect(met.stdout.split('\n').filter((line) => line.length > 0)).toHaveLength(1);
  expect(met.stdout).toContain('MET');

  const violated = await runChecker([violationPath]);
  expect(violated.code, violated.stderr).toBe(1);
  // A failing human run keeps stdout a data channel (empty).
  expect(violated.stdout).toBe('');

  // --json is a deterministic document and repeats the honesty.
  const jsonChecked = await runChecker(['--json', violationPath]);
  expect(jsonChecked.code).toBe(1);
  const report = JSON.parse(jsonChecked.stdout) as {
    format: string;
    exitCode: number;
    artifacts: Array<{
      verdict: string;
      violations: unknown[];
      honoViolations: Array<{ moduleId: string }>;
    }>;
    summary: { violated: number };
  };
  expect(report.format).toBe('openelement.browser-entry-graph-check/1');
  expect(report.exitCode).toBe(1);
  expect(report.artifacts[0]!.verdict).toBe('VIOLATED');
  // The live VIOLATED list is the Hono one; the retired executor-entry list
  // stays empty (RK-01).
  expect(report.artifacts[0]!.violations).toEqual([]);
  expect(report.artifacts[0]!.honoViolations[0]!.moduleId).toBe(honoModuleId);
  expect(jsonChecked.stdout).not.toContain(REPO_ROOT);

  // Usage errors are fail-closed too (no vacuous pass).
  const noArgs = await runChecker([]);
  expect(noArgs.code).toBe(2);
  expect(noArgs.stderr).toContain('no artifact supplied');
});

test('T6 observer purity: chunks are identical with and without the plugin', async () => {
  const root = await makeDirectFixture('purity', SHELL_ENTRY);
  const baseline = await runDirectBuild({ root, plugin: false });
  const observed = await runDirectBuild({ root, plugin: true });

  expect(baseline.chunks.map((chunk) => chunk.fileName)).toEqual(
    observed.chunks.map((chunk) => chunk.fileName),
  );
  for (const [index, chunk] of baseline.chunks.entries()) {
    const other = observed.chunks[index]!;
    expect(other.moduleIds, chunk.fileName).toEqual(chunk.moduleIds);
    expect(other.imports, chunk.fileName).toEqual(chunk.imports);
    expect(other.dynamicImports, chunk.fileName).toEqual(chunk.dynamicImports);
    expect(other.code.length, chunk.fileName).toBe(chunk.code.length);
    const digest = (code: string) => createHash('sha256').update(code).digest('hex');
    expect(digest(other.code), chunk.fileName).toBe(digest(chunk.code));
  }
  // The only output difference is the observer's own asset.
  expect(baseline.assets.has(GRAPH_ASSET)).toBe(false);
  expect(observed.assets.has(GRAPH_ASSET)).toBe(true);
  expect([...observed.assets.keys()].filter((file) => !baseline.assets.has(file))).toEqual([
    GRAPH_ASSET,
  ]);
});

test('T7 determinism: two observer builds emit byte-identical artifacts', async () => {
  const root = await makeDirectFixture('determinism', SHELL_ENTRY);
  const first = await runDirectBuild({ root, plugin: true });
  const second = await runDirectBuild({ root, plugin: true });
  const firstSource = first.assets.get(GRAPH_ASSET);
  const secondSource = second.assets.get(GRAPH_ASSET);
  expect(firstSource).toBeDefined();
  expect(secondSource).toBeDefined();
  expect(secondSource).toEqual(firstSource);
  const digest = (source: string) => createHash('sha256').update(source).digest('hex');
  expect(digest(secondSource!)).toBe(digest(firstSource!));
  // Same chunk identities in both builds (the artifact's chunk facts are the real ones).
  expect(first.chunks.map((chunk) => chunk.fileName)).toEqual(
    second.chunks.map((chunk) => chunk.fileName),
  );
});

test('the executor-entry table is retired empty, and every future entry must be live', () => {
  // RK-01: the four ids named deleted Alpha17 modules, so the gate's MET was
  // vacuous. The retirement deletes the table; the digest is pinned so a
  // checker from another revision refuses to judge.
  expect(EXECUTOR_ENTRY_RELATIVE_MODULES).toEqual([]);
  expect(executorEntryModuleIds('packages/element')).toEqual([]);
  // LIVENESS CANARY: this is the assertion that would have caught the dead
  // table. If a future reviewed change re-adds an entry, that module must exist
  // in the audited element package — else this test exits non-zero instead of
  // letting a dead denylist quietly claim a vacuous MET. (It is vacuously true
  // for the empty retirement table by construction; the retirement itself is
  // pinned above and refused by the evaluator's drift guard.)
  const elementRoot = join(REPO_ROOT, 'packages', 'element');
  for (const modulePath of EXECUTOR_ENTRY_RELATIVE_MODULES) {
    expect(existsSync(join(elementRoot, modulePath)), modulePath).toBe(true);
  }
  // A reviewed change to the table changes this literal in the same commit.
  expect(browserEntryGraphGateListDigest()).toBe(
    'sha256:03dcdea31677715bfa8151a4a863c250ee03f66ce7977a2fa8f8c76406e12601',
  );
  // The pre-retirement digest (four deleted ids) must never come back.
  expect(browserEntryGraphGateListDigest()).not.toBe(
    'sha256:db632836f1e28bbfd8f4b5c876bb4d8c1eceffe4ccdd25a90bff44c8548631b2',
  );
});

test('the executor-entry liveness canary refuses an all-dead table (4/4 unresolvable)', async () => {
  // RK-01's canary at the writer boundary: a NON-empty table whose entries ALL
  // fail to resolve under the audited element package is a dead denylist — the
  // writer reports the capture incomplete, which the checker turns into
  // UNPROVEN (exit 2), never a vacuous MET. The shipped table is retired empty,
  // so the canary is inert today; the helper is tested with an injected table so
  // the positive case exists before it is ever needed again.
  const root = await makeTempRoot();
  const hypotheticalTable = ['src/executor/a.ts', 'src/executor/b.ts'] as const;
  expect(isExecutorEntryGateListDead(root, hypotheticalTable)).toBe(true);
  await writeFixtureFile(join(root, 'src', 'executor', 'a.ts'), 'export {};\n');
  expect(isExecutorEntryGateListDead(root, hypotheticalTable)).toBe(false);
  expect(isExecutorEntryGateListDead(root, ['src/executor/a.ts'])).toBe(false);
  // The retired empty table answers "not dead" by construction: there is no
  // denylist left whose liveness could be refuted.
  expect(isExecutorEntryGateListDead(root)).toBe(false);
});

test('the observer has no graph-mutating hook and reports incomplete instead of failing the build', () => {
  const plugin = browserEntryGraphPlugin(directPluginOptions(join(REPO_ROOT, 'www')));
  expect(plugin.name).toBe('open:browser-entry-graph');
  expect(plugin.apply).toBe('build');
  // Observer-only: no hook may resolve, load or transform a module.
  for (const hook of ['resolveId', 'load', 'transform', 'transformIndexHtml'] as const) {
    expect(plugin[hook], hook).toBeUndefined();
  }

  const emitted: Array<{ type: string; fileName: string; source: string }> = [];
  const context = {
    emitFile: (asset: { type: string; fileName: string; source: string }) => emitted.push(asset),
  };
  // An empty bundle cannot carry the claim: the hook must still not throw, and
  // the emitted artifact must say UNPROVEN at the checker boundary.
  expect(() =>
    (
      plugin.generateBundle as unknown as (this: unknown, options: object, bundle: object) => void
    ).call(context, {}, {}),
  ).not.toThrow();
  expect(emitted).toHaveLength(1);
  expect(emitted[0]!.fileName).toBe(GRAPH_ASSET);
  const incomplete = JSON.parse(emitted[0]!.source) as { status: string; reason: string };
  expect(incomplete.status).toBe('incomplete');
  expect(incomplete.reason).toBe('no-emitted-chunks');
  const evaluation = evaluateBrowserEntryGraphArtifact(incomplete);
  expect(evaluation.verdict).toBe('UNPROVEN');
  expect(evaluation.reason).toBe('artifact-incomplete');
});

test('the writer decodes the known style-asset virtual id and reports an unknown one incomplete', () => {
  const emitViaPlugin = (bundle: object): { fileName: string; source: string } => {
    const plugin = browserEntryGraphPlugin(directPluginOptions(join(REPO_ROOT, 'www')));
    const emitted: Array<{ type: string; fileName: string; source: string }> = [];
    const context = {
      emitFile: (asset: { type: string; fileName: string; source: string }) => emitted.push(asset),
      // generateBundle's documented fallback: every emitted module answers.
      getModuleInfo: (id: string) => ({ id }),
    };
    (
      plugin.generateBundle as unknown as (this: unknown, options: object, bundle: object) => void
    ).call(context, {}, bundle);
    expect(emitted).toHaveLength(1);
    return { fileName: emitted[0]!.fileName, source: emitted[0]!.source };
  };
  const chunk = (moduleId: string) => ({
    'islands/client.js': {
      type: 'chunk',
      fileName: 'islands/client.js',
      isEntry: true,
      isDynamicEntry: false,
      facadeModuleId: '\0virtual:open-client-entry',
      imports: [],
      dynamicImports: [],
      implicitlyLoadedBefore: [],
      modules: {
        '\0virtual:open-client-entry': { renderedLength: 10 },
        [moduleId]: { renderedLength: 20 },
      },
    },
  });

  // Known scheme: the absolute CSS path is decoded and re-anchored; the raw
  // opaque id and the machine path never reach the artifact.
  const cssPath = join(REPO_ROOT, 'packages', 'ui', 'src', 'open-button.css');
  const encoded = `\0oe-style-asset:${Buffer.from(cssPath, 'utf8').toString('base64url')}.js`;
  const decoded = emitViaPlugin(chunk(encoded));
  expect(decoded.fileName).toBe(GRAPH_ASSET);
  expect(decoded.source).not.toContain(cssPath);
  expect(decoded.source).not.toContain(encoded);
  const decodedArtifact = JSON.parse(decoded.source) as {
    status: string;
    parsedModuleIds?: string[];
    chunks?: Array<{ modules: Array<{ id: string }> }>;
  };
  expect(decodedArtifact.status).toBe('complete');
  const decodedIds = [
    ...(decodedArtifact.parsedModuleIds ?? []),
    ...(decodedArtifact.chunks ?? []).flatMap((chunk) => chunk.modules.map((module) => module.id)),
  ];
  expect(decodedIds).toContain('\0oe-style-asset:file:packages/ui/src/open-button.css');
  expect(evaluateBrowserEntryGraphArtifact(decodedArtifact).verdict).toBe('MET');

  // Unknown `\0` scheme: incomplete, never an opaque publication.
  const unknown = emitViaPlugin(chunk('\0oe-unknown:<opaque-machine-stuff>'));
  const unknownArtifact = JSON.parse(unknown.source) as { status: string; reason: string };
  expect(unknownArtifact.status).toBe('incomplete');
  expect(unknownArtifact.reason).toBe('module-id-unnormalizable');
});

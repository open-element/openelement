/**
 * @openelement/router — M10-P1 browser-entry module-graph evidence.
 *
 *   T1  real Router CLI: normalized graph with one active island and its
 *       stylesheet. The second, SSR-only island renders but has no attribution.
 *   T2  direct Vite build of the generated shell (write:false): MET, equal
 *       chunks with and without observation, byte-identical repeated evidence.
 *   T4  exact identity: a `node_modules/probe/facade-host.ts` copy is not a
 *       classified element module (no suffix matching).
 *   T5  forged artifacts derived from T1/T2 (missing/malformed/incomplete/
 *       absolute/dangling/unreachable/self-inconsistent)
 *       → checker UNPROVEN exit 2; a forged "green" summary cannot hide a
 *       loaded Hono violation.
 *
 * Fixtures are programmatic temp directories at the repo root (`.tmp-*`,
 * Git-ignored). They live INSIDE the workspace so the real router build finds
 * the same `pnpm-workspace.yaml` anchor and every emitted id normalizes to a
 * workspace-relative spelling — the artifact must never carry a machine path.
 */

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { expect, test, afterAll } from 'vitest';
import { browserEntryGraphPlugin } from '../src/vite/internal/browser-entry-graph.ts';
import {
  STYLE_ASSET_VIRTUAL_MODULE_PREFIX,
  deriveBrowserEntryGraphHonoReport,
  deriveBrowserEntryGraphDiagnostics,
  evaluateBrowserEntryGraphArtifact,
  isNormalizedBrowserEntryGraphModuleId,
  type BrowserEntryGraphArtifact,
} from '../src/vite/internal/browser-entry-graph-artifact.ts';
import {
  GRAPH_ASSET,
  PAGE_SOURCE,
  REPO_ROOT,
  SHELL_ENTRY,
  directPluginOptions,
  islandSource,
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
  await writeFixtureFile(
    join(root, 'app', 'islands', 'probe-ssr-only.tsx'),
    islandSource('none', true, true).replace("tag: 'probe-counter'", "tag: 'probe-ssr-only'"),
  );
  await writeFixtureFile(
    join(root, 'app', 'routes', 'index.tsx'),
    PAGE_SOURCE.replace(
      '</main>',
      '<probe-ssr-only></probe-ssr-only><form data-open-enhance><button>Send</button></form></main>',
    ),
  );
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
  expect(artifact.entry.chunkFile).toMatch(/^islands\/client-[\w-]{8}\.js$/);
  // An SSR-only component is present in the rendered document and absent from
  // browser attribution. Admitting it to the observer would make the graph incomplete.
  const html = await readFile(join(root, 'dist', 'index.html'), 'utf8');
  expect(html).toContain(`src="/client/${artifact.entry.chunkFile}"`);
  expect(html).toMatch(/<probe-ssr-only[^>]*><template shadowrootmode="open"/);
  expect(artifact.islands).toHaveLength(1);
  expect(artifact.islands[0]!.tag).toBe('probe-counter');
  expect(artifact.islands[0]!.moduleId).toMatch(
    /\.tmp-browser-entry-graph-[^/]+\/app\/islands\/probe-counter\.tsx$/u,
  );
  expect(artifact.islands[0]!.chunkFile).toMatch(/^islands\/island-[\w-]{8}\.js$/u);
  expect(artifact.parsedModuleIds.length).toBeGreaterThan(0);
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
  expect(artifact.parsedModuleIds).toEqual(
    expect.arrayContaining([
      'packages/router/src/vite/internal/ssg/island-scheduler.ts',
      'packages/router/src/vite/internal/ssg/enhance-client.ts',
    ]),
  );
  expect(
    allArtifactIds.filter((id) =>
      id.startsWith('packages/router/src/vite/internal/server-runtime/'),
    ),
    'the production browser graph must stay free of the Router server runtime',
  ).toEqual([]);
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
  expect(evaluation.verdict, JSON.stringify(evaluation.honoViolations, null, 2)).toBe('MET');
  expect(evaluation.honoViolations).toEqual([]);

  const checked = await runChecker([relative(REPO_ROOT, artifactPath)]);
  expect(checked.code, checked.stderr).toBe(0);
  expect(checked.stdout).toContain('MET');
  evidence = { t1: artifact };
  checkCyclicAttribution(structuredClone(artifact));
});

// Hono attribution must agree through every edge type, including cycles.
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
      const report = deriveBrowserEntryGraphHonoReport(graph);
      const expected = (moduleId: string) =>
        renderedLength ? [{ moduleId, chunkFile: file, islands: [island.tag] }] : [];
      expect(report.loadedViolations).toEqual(expected(hono));
      expect(report.parsedOnlyResidues.includes(hono)).toBe(!renderedLength);
      graph.chunks.reverse();
    }
    root[edge].pop();
  }
}

test('the shell builds with a MET graph, identical observer-free chunks and stable evidence', async () => {
  const root = await makeDirectFixture('shell-met', SHELL_ENTRY);
  const baseline = await runDirectBuild({ root, plugin: false });
  const build = await runDirectBuild({ root, plugin: true });
  const repeat = await runDirectBuild({ root, plugin: true });
  expect(build.chunks).toEqual(baseline.chunks);
  expect(repeat.chunks.map((chunk) => chunk.fileName)).toEqual(
    build.chunks.map((chunk) => chunk.fileName),
  );
  expect([...build.assets.keys()].filter((file) => !baseline.assets.has(file))).toEqual([
    GRAPH_ASSET,
  ]);
  const source = build.assets.get(GRAPH_ASSET);
  expect(source, 'the observer must emit its asset in a write:false build').toBeDefined();
  expect(source).not.toContain(REPO_ROOT);
  expect(repeat.assets.get(GRAPH_ASSET)).toBe(source);

  const artifact = readGraphArtifact(source!, 'T2');
  expect(artifact.entry.chunkFile).toBe('islands/client.js');
  expect(artifact.islands).toEqual([]);
  expect(artifact.element.packageRoot).toBe('packages/element');

  const evaluation = evaluateBrowserEntryGraphArtifact(artifact);
  expect(evaluation.verdict, JSON.stringify(evaluation, null, 2)).toBe('MET');
  expect(evaluation.honoViolations).toEqual([]);
  // The report still shows what the sanctioned leaf path imports.
  expect(evaluation.diagnostics.leafSurface).toContain(
    'packages/element/src/internal/compiled/runtime/recipe.ts',
  );
  expect(evaluation.loadedModuleCount).toBeGreaterThan(0);

  if (evidence !== undefined) {
    evidence.t2 = source!;
  }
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

test('T4 exact identity: a foreign same-named module stays outside Element diagnostic categories', async () => {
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
  expect(evaluation.honoViolations).toEqual([]);
  const reported = [
    ...evaluation.diagnostics.executorSupport,
    ...evaluation.diagnostics.serverPrivate,
    ...evaluation.diagnostics.authoring,
    ...evaluation.diagnostics.leafSurface,
  ];
  expect(reported).not.toContain(foreignId);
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

  // Put one rendered Hono module in a real island chunk.
  const honoModuleId = 'node_modules/hono/dist/index.js';
  const violationProbe = structuredClone(realEvidence.t1);
  const island = violationProbe.islands[0]!;
  const islandChunk = violationProbe.chunks.find((chunk) => chunk.file === island.chunkFile)!;
  islandChunk.modules.push({ id: honoModuleId, renderedLength: 1 });
  if (!violationProbe.parsedModuleIds.includes(honoModuleId)) {
    violationProbe.parsedModuleIds.push(honoModuleId);
  }
  violationProbe.diagnostics = deriveBrowserEntryGraphDiagnostics(violationProbe);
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
  hiddenViolation.diagnostics = deriveBrowserEntryGraphDiagnostics(hiddenViolation);
  // 10. Self-inconsistent summary (forged green): the chunk facts load no
  // authoring module, so a summary that claims one must be caught rather than
  // reported as MET.
  const hiddenViolationSummary = cloneViolation();
  (hiddenViolationSummary.diagnostics as { authoring: string[] }).authoring = [
    'packages/element/src/index.ts',
  ];
  // 11. The bundler's opaque style-asset id (base64url of an absolute path)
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
  // 12. A non-canonical spelling of the loaded Hono id must not evade the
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
    [
      'hidden violation summary',
      await writeForged('hidden-violation-summary', hiddenViolationSummary),
      'diagnostics-summary-mismatch',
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
      honoViolations: Array<{ moduleId: string }>;
    }>;
    summary: { violated: number };
  };
  expect(report.format).toBe('openelement.browser-entry-graph-check/2');
  expect(report.exitCode).toBe(1);
  expect(report.artifacts[0]!.verdict).toBe('VIOLATED');
  expect(report.artifacts[0]!.honoViolations[0]!.moduleId).toBe(honoModuleId);
  expect(jsonChecked.stdout).not.toContain(REPO_ROOT);

  // Usage errors are fail-closed too (no vacuous pass).
  const noArgs = await runChecker([]);
  expect(noArgs.code).toBe(2);
  expect(noArgs.stderr).toContain('no artifact supplied');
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

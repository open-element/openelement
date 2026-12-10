/**
 * DUP-02 — one scan pass reads and parses each module ONCE.
 *
 * The defect: a single `open:core` `buildStart` (or dev rescan, or client build)
 * ran several discovery stages over largely the same authored sources — the
 * route scanner, the island scanner, the foreign-tag scanner, the
 * resolver-driven module-graph walks, the package-admission derivation, the
 * recipe graph, the server-rendered style discovery. Each stage read the file
 * for itself and asked the compiler for the same facts again; a route module
 * cost several reads and several parses per pass.
 *
 * This suite measures the pass-scoped memo (`scan-pass.ts`) against the
 * pre-change shape on the SAME fixtures and the SAME stages:
 *
 *   - a unit arm: ONE `createScanPass` supplies the route scan, two discovery
 *     walks and the admission-style per-module re-read;
 *   - a REAL `buildStart` arm in production stage order: route (+ static
 *     component) scan → island scan → module-graph walk → foreign-tag scan over
 *     one route module, the component it reaches and one island module;
 *   - a REAL client-build arm: `serverRenderedStyleEdgesPlugin.buildStart` — the
 *     resolver-driven server-rendered discovery walk AND the consumer loop that
 *     compiles every walked module — over a two-module seed graph;
 *   - the dev `configureServer` startup package scan: its route scan and
 *     package-admission derivation walk the same routes, so ONE pass serves
 *     both;
 *   - a control arm: every stage gets its own fresh direct scan sources — the
 *     per-stage cache the fix removes — so the contract "the pass removes the
 *     multiplication" is measured, not assumed.
 *
 * The counts are real: `readFile` is counted through a `node:fs/promises` mock
 * restricted to the fixture root (the publish-manifest suite's own pattern), and
 * analysis work is counted at the analyzer boundary. The staged RESULTS must be
 * byte-identical where a control arm runs the same stages, so the pass can only
 * remove work, never change an answer.
 *
 * NOT routed through the pass (named in the seams row as REMAINING, each a
 * single reader of a module no other stage of the pass reads): the syntax-only
 * `definePage(...)` parse is served by the pass's AST memo (not a disk read of
 * its own), the page-module style-declaration `readFileSync` in
 * `static-component-scanner.ts`, the TypeScript barrel parse in
 * `recipe-component-edges.ts` (served by the pass's `sourceFile` memo), and the
 * server-component lane's resolver reads in `server-component-host.ts`. Those
 * are reader COUNT boundaries, not second copies of a module the walk read.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { analyzeModuleSemantics, createClassCandidateRegistry } from '@openelement/compiler';
import { ROUTER_MODULE_VOCABULARY } from '@openelement/protocol/module-vocabulary';
import {
  createDirectScanSources,
  type ModuleScanSources,
} from '../src/vite/internal/scan-module-sources.ts';
import { createScanPass, readScannedSource } from '../src/vite/internal/scan-pass.ts';
import { walkModuleGraph } from '../src/vite/internal/module-graph-walk.ts';
import { scanRoutes } from '../src/vite/internal/ssg/route-scanner.ts';
import { scanIslandMeta, scanIslands } from '../src/vite/internal/ssg/island-scanner.ts';
import { scanForeignTags } from '../src/vite/internal/ssg/foreign-tag-scanner.ts';
import { serverRenderedStyleEdgesPlugin } from '../src/vite/internal/style-assets-server-edges.ts';
import { createOpenPluginState } from '../src/vite/plugin-config.ts';
import { scanStartupPackageIslands } from '../src/vite/plugin-scan-packages.ts';

const counters = vi.hoisted(() => ({
  reads: new Map<string, number>(),
  /** Every analysis request that reached an analyzer, pass or direct. */
  analyses: 0,
}));

// The read counter: only fixture-root reads are attributed, so unrelated fs
// traffic (Vitest itself, the temp-dir bookkeeping) cannot skew the numbers.
vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...original,
    readFile: ((...args: Parameters<typeof original.readFile>) => {
      const file = args[0];
      if (typeof file === 'string' && file.includes('/oe-scan-pass-dup-')) {
        counters.reads.set(file, (counters.reads.get(file) ?? 0) + 1);
      }
      return original.readFile(...args);
    }) as typeof original.readFile,
  };
});

/** Wrap direct scan sources so every analyzer request is counted. */
function countingSources(): ModuleScanSources {
  const direct = createDirectScanSources();
  return {
    analyzeRouterModule(source, file) {
      counters.analyses += 1;
      return direct.analyzeRouterModule(source, file);
    },
  };
}

/** The fixture's relative resolver (the walk takes the bundler's answers). */
function relativeResolver() {
  return {
    async resolve(specifier: string, importer?: string) {
      if (importer === undefined || !specifier.startsWith('.')) return null;
      const [pathPart, ...rest] = specifier.split(/(?=[?#])/);
      const suffix = rest.join('');
      const base = resolve(dirname(importer), pathPart);
      for (const extension of ['', '.tsx', '.ts', '.js', '.jsx']) {
        const candidate = `${base}${extension}`;
        try {
          const { statSync } = await import('node:fs');
          if (!statSync(candidate).isFile()) continue;
          return { id: `${candidate}${suffix}` };
        } catch {
          // probe the next spelling
        }
      }
      return null;
    },
  };
}

interface StageRun {
  routes: unknown;
  walkFiles: string[];
  reads: number;
  analyses: number;
  /** Per-file read counts (the memo's own claims are checked against these). */
  readCounts: Map<string, number>;
}

/** Total disk reads the fixture counter observed. */
function totalDiskReads(): number {
  return counters.reads.size === 0 ? 0 : [...counters.reads.values()].reduce((a, b) => a + b, 0);
}

let root: string;
let routeFile: string;
let routesDir: string;
let contentFile: string;
let islandsRoot: string;
let islandFile: string;
let styleEntry: string;
let styleChild: string;
/** The pass arm's counters, already read from the production `ScanPass`. */
let passStats: { reads: number; analyses: number; parses: number; hits: number };

/** Run the fixed stages on ONE pass. */
async function runPassArm(): Promise<StageRun> {
  counters.reads.clear();
  counters.analyses = 0;
  const pass = createScanPass(countingSources());
  const resolver = relativeResolver();
  const routes = await scanRoutes(routesDir, '', { root, sources: pass });
  const readsAfterRouteScan = pass.stats.reads;
  const walkA = await walkModuleGraph(resolver, [routeFile], { sources: pass });
  // The second walker (the admission derivation's shape) must add no work.
  await walkModuleGraph(resolver, [routeFile], { sources: pass });
  // The admission derivation's own loop: it iterates the walk's files and asks
  // for each module's source and facts once more (the pre-change shape).
  for (const file of walkA.files) {
    await readScannedSource(pass, file);
    const source = await readScannedSource(pass, file);
    if (source !== undefined) pass.analyzeRouterModule(source, file);
  }
  // DUP-02's own contract: the 2nd walk and the re-read loop add no disk work.
  expect(pass.stats.reads).toBe(readsAfterRouteScan);
  passStats = { ...pass.stats };
  return {
    routes,
    walkFiles: walkA.files,
    reads: totalDiskReads(),
    analyses: counters.analyses,
    readCounts: new Map(counters.reads),
  };
}

/** Run the same stages with a FRESH direct source set per stage (pre-change). */
async function runControlArm(): Promise<StageRun> {
  counters.reads.clear();
  counters.analyses = 0;
  const resolver = relativeResolver();
  const routes = await scanRoutes(routesDir, '', { root, sources: countingSources() });
  const walkA = await walkModuleGraph(resolver, [routeFile], { sources: countingSources() });
  await walkModuleGraph(resolver, [routeFile], { sources: countingSources() });
  const replay = createDirectScanSources();
  for (const file of walkA.files) {
    const source = await readFile(file, 'utf8');
    counters.analyses += 1;
    replay.analyzeRouterModule(source, file);
  }
  return {
    routes,
    walkFiles: walkA.files,
    reads: totalDiskReads(),
    analyses: counters.analyses,
    readCounts: new Map(counters.reads),
  };
}

/**
 * The REAL `open:core` buildStart stage order, all on ONE pass: route (+ static
 * component) scan, island scan, module-graph walk, foreign-tag scan.
 */
async function runRealBuildStartComposition(makeSources: () => ModuleScanSources): Promise<{
  routes: unknown;
  walkFiles: string[];
  islandTags: string[];
  foreignTags: string[];
  pass: ReturnType<typeof createScanPass> | undefined;
}> {
  const sources = makeSources();
  const pass = 'stats' in sources ? (sources as ReturnType<typeof createScanPass>) : undefined;
  const resolver = relativeResolver();
  const routes = await scanRoutes(routesDir, '', { root, sources });
  const islandFiles = await scanIslands(islandsRoot);
  await scanIslandMeta(islandsRoot, islandFiles, root, undefined, sources);
  const walk = await walkModuleGraph(resolver, [routeFile], { sources });
  const foreign = await scanForeignTags({
    routesDir,
    islandsDir: islandsRoot,
    routeFiles: ['index.tsx'],
    islandFiles,
    knownTags: new Set(['index-page', 'my-island']),
    sources,
  });
  return {
    routes,
    walkFiles: walk.files,
    islandTags: islandFiles,
    foreignTags: foreign.foreignTags,
    pass,
  };
}

let passRun: StageRun;
let controlRun: StageRun;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'oe-scan-pass-dup-'));
  routesDir = join(root, 'app', 'routes');
  routeFile = join(routesDir, 'index.tsx');
  contentFile = join(root, 'app', 'components', 'content.tsx');
  islandsRoot = join(root, 'app', 'islands');
  islandFile = join(islandsRoot, 'my-island.tsx');
  styleEntry = join(root, 'app', 'style-graph', 'entry.tsx');
  styleChild = join(root, 'app', 'style-graph', 'child.ts');
  for (const [path, content] of [
    [
      routeFile,
      [
        "import { definePage } from '@openelement/router';",
        "import Content from '../components/content.tsx';",
        'export default definePage(Content);',
        '',
      ].join('\n'),
    ],
    [contentFile, 'export default function Content() { return <div><oe-proof /></div>; }\n'],
    [
      islandFile,
      [
        "import { defineIslandConfig } from '@openelement/router';",
        'export const openElement = defineIslandConfig({ ssr: false });',
        'export default function MyIsland() {',
        '  return <div class="island"><sl-button /></div>;',
        '}',
        '',
      ].join('\n'),
    ],
    [
      styleEntry,
      [
        "import './child.ts';",
        'export default function StylePage() {',
        '  return <main><h1>style graph</h1></main>;',
        '}',
        '',
      ].join('\n'),
    ],
    [styleChild, "export const marker = 'style-child';\n"],
  ] as const) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, 'utf8');
  }
  passRun = await runPassArm();
  controlRun = await runControlArm();
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

test('the pass reads and analyzes each module once, however many stages run', () => {
  // Two authored modules (the route and the component it imports).
  expect(passStats.reads).toBe(2);
  expect(passStats.analyses).toBe(2);
  // The page-facts syntax read is the ONE TypeScript parse the pass performs.
  expect(passStats.parses).toBe(1);
  // The disk counter agrees with the memo: one read per module, not per stage.
  expect(passRun.reads).toBe(2);
  expect([...passRun.readCounts.values()].sort()).toEqual([1, 1]);
});

test('without a pass the same stages multiply the reads and analyses', () => {
  // The control performs the same work per stage: strictly more reads and more
  // analyzer requests than the one-per-module pass. The numbers are asserted as
  // an inequality on purpose — the contract is "the pass removes the
  // multiplication", not a frozen stage count.
  expect(controlRun.reads).toBeGreaterThan(passRun.reads * 2);
  expect(controlRun.analyses).toBeGreaterThan(passRun.analyses * 2);
  expect(controlRun.reads).toBeGreaterThan(1);
});

test('the memo removes work only: every staged result is byte-identical', () => {
  expect(JSON.stringify(passRun.routes)).toEqual(JSON.stringify(controlRun.routes));
  expect(passRun.walkFiles).toEqual(controlRun.walkFiles);
});

test('the analyzer the pass exposes is the project fact shape, not a second analysis', () => {
  // A direct analyzer call on the same source yields the identical frozen shape
  // the pass returns for the same (file, source) — the pass never re-derives
  // semantics of its own.
  const pass = createScanPass(createDirectScanSources());
  const source = 'export const marker = 1;\n';
  const probe = join(root, 'app', 'probe.ts');
  // The project analyzer additionally COLLECTS the static specifier and
  // literal-dynamic-import lists the walk needs (`collectSpecifiers`); every
  // semantic fact is the compiler's own, byte-equal to a direct analysis.
  const {
    dynamicImportSpecifiers: _dynamic,
    moduleSpecifiers: _specifiers,
    ...viaPass
  } = pass.analyzeRouterModule(source, probe);
  const direct = analyzeModuleSemantics(source, probe, { vocabulary: ROUTER_MODULE_VOCABULARY });
  expect(viaPass).toEqual(direct);
  expect(pass.analyzeRouterModule(source, probe).moduleSpecifiers).toEqual([]);
  expect(pass.stats.analyses).toBe(1);
  expect(pass.sourceFile(join(root, 'app', 'probe.ts'), source).fileName).toBe(
    join(root, 'app', 'probe.ts'),
  );
});

test('the REAL buildStart stage order reads each module exactly once', async () => {
  counters.reads.clear();
  counters.analyses = 0;
  const run = await runRealBuildStartComposition(() => createScanPass(countingSources()));
  const pass = run.pass!;
  // The composition really ran the production stages over the fixture: the walk
  // reached the route module and the component it imports, the island scan found
  // the island, and the foreign-tag scan saw the island's `<sl-button>`.
  expect(run.walkFiles).toContain(routeFile);
  expect(run.walkFiles).toContain(contentFile);
  expect(run.islandTags).toEqual(['my-island.tsx']);
  expect(run.foreignTags).toContain('sl-button');

  // One read per authored module for the WHOLE pass, no matter how many stages
  // needed the bytes: the route (route scan + walk + foreign-tag scan), the
  // component it reaches (enhanced-form probe + walk), and the island (island
  // scan + foreign-tag scan).
  for (const file of [routeFile, contentFile, islandFile]) {
    expect(counters.reads.get(file), `${file} was read more than once in one pass`).toBe(1);
  }
  // The memo's own counter accounts for every disk read the stages performed:
  // no stage read outside the pass.
  expect(pass.stats.reads).toBe(3);
  expect(totalDiskReads()).toBe(pass.stats.reads);
  // The analyzer memo was used too, and it now covers EVERY stage: the route
  // module is analyzed by the route scan and again by the walk, the component by
  // the enhanced-form probe and the walk, and the island by the foreign-tag scan
  // — three distinct modules, one analysis each (DUP-06: the foreign-tag scan
  // reads the pass's facts under the module's real path instead of running its
  // own analyzer twice with a fake file name).
  expect(pass.stats.analyses).toBe(3);
  // The syntax-only parses are the page-facts read AND the island sidecar read
  // (DUP-06: the sidecar AST is served by the pass's parse memo, one per
  // module), never one per calling stage.
  expect(pass.stats.parses).toBe(2);
});

test('without a pass the REAL buildStart stage order multiplies the reads', async () => {
  counters.reads.clear();
  counters.analyses = 0;
  const run = await runRealBuildStartComposition(() => countingSources());
  expect(run.pass).toBeUndefined();
  // The same stages, each with its own fresh direct sources: the route module is
  // read by the route scan, the walk and the foreign-tag scan; the island module
  // by the island scan and the foreign-tag scan; the imported component by the
  // enhanced-form probe and the walk.
  expect(counters.reads.get(routeFile)).toBeGreaterThan(1);
  expect(counters.reads.get(contentFile)).toBeGreaterThan(1);
  expect(counters.reads.get(islandFile)).toBeGreaterThan(1);
  expect(totalDiskReads()).toBeGreaterThan(3);
});

test('the client-build style-discovery consumer reads the walked modules through the pass', async () => {
  counters.reads.clear();
  counters.analyses = 0;
  const pass = createScanPass(countingSources());
  const resolver = relativeResolver();
  const infos: string[] = [];
  const warnings: string[] = [];
  const plugin = serverRenderedStyleEdgesPlugin(
    {},
    { files: [styleEntry], specifiers: [] },
    { emit: async () => {} },
    createClassCandidateRegistry(),
    [],
    undefined,
    'auto',
    [],
    () => null,
    () => null,
    undefined,
    pass,
  );
  const context = {
    resolve: (specifier: string, importer?: string) => resolver.resolve(specifier, importer),
    info: (message: string) => {
      infos.push(message);
    },
    warn: (message: string) => {
      warnings.push(message);
    },
  };
  const buildStart = plugin.buildStart as unknown as (this: typeof context) => Promise<void>;
  await buildStart.call(context);

  // The resolver walk read each seed module once through the pass...
  expect(pass.stats.reads).toBe(2);
  // ...and the consumer loop that compiles every walked module took the same
  // bytes from the memo: exactly ONE disk read per module for the whole pass.
  expect(counters.reads.get(styleEntry)).toBe(1);
  expect(counters.reads.get(styleChild)).toBe(1);
  expect(totalDiskReads()).toBe(pass.stats.reads);
  expect(infos.some((line) => line.includes('walked 2 module(s)'))).toBe(true);
  expect(warnings).toEqual([]);
});

test('the dev configureServer startup package scan is ONE pass over its routes', async () => {
  /**
   * The startup scan (`plugin-watch.ts` creates the pass and hands it to
   * `scanStartupPackageIslands`) runs the route scan and the AUTO package
   * admission derivation — whose module-graph walk seeds the same route files —
   * so the route module is read once, not once per stage.
   */
  const startupSources = (makeSources: () => ModuleScanSources) => {
    const state = createOpenPluginState({ routesDir: 'app/routes', islandsDir: 'app/islands' });
    state.viteRoot = root;
    return { state, resolver: relativeResolver(), sources: makeSources() };
  };

  counters.reads.clear();
  counters.analyses = 0;
  const pass = createScanPass(countingSources());
  const active = startupSources(() => pass);
  await scanStartupPackageIslands(active.state, active.resolver, active.sources);
  // The startup composition's own pass counter accounts for every read: the
  // route scan and the admission walk shared the route module, and the walk read
  // the imported component and the island seed once each.
  expect(pass.stats.reads).toBe(3);
  expect(counters.reads.get(routeFile)).toBe(1);
  expect(counters.reads.get(contentFile)).toBe(1);
  expect(counters.reads.get(islandFile)).toBe(1);
  expect(totalDiskReads()).toBe(pass.stats.reads);

  // Control: the same startup composition with per-stage direct sources reads
  // the route module twice (route scan + admission walk).
  counters.reads.clear();
  counters.analyses = 0;
  const control = startupSources(() => countingSources());
  await scanStartupPackageIslands(control.state, control.resolver, control.sources);
  expect(counters.reads.get(routeFile)).toBeGreaterThan(1);
  expect(totalDiskReads()).toBeGreaterThan(pass.stats.reads);
});

/**
 * check-browser-entry-graph.test.ts — the checker's failure directions.
 *
 * The checked artifact is produced by the router client build; the REAL-build
 * evidence (a real router CLI build that is VIOLATED, and a real Vite build
 * that is MET, plus observer purity and artifact determinism) lives in
 * `packages/router/__tests__/browser-entry-graph.test.ts`. This suite pins the
 * checker's own contract at the unit/process boundary:
 *
 *   - verdict mapping: MET exit 0, VIOLATED exit 1, UNPROVEN exit 2 (including
 *     mixed inputs, where a proven violation dominates);
 *   - fail-closed input handling: missing file, malformed JSON, incomplete
 *     capture, absolute id, unreachable chunk, dangling edge, unparsed entry,
 *     empty chunk list, a pre-retirement executor-entry table/digest,
 *     self-inconsistent summary, ambiguous module/chunk attribution →
 *     UNPROVEN with a stable reason;
 *   - report-only categories never gate: executor support, server-private,
 *     authoring and generated-leaf modules are reported but leave the verdict
 *     at MET; parsed-only Hono residues are diagnosed, not gated. The
 *     executor-entry predicate itself RETIRED empty on 2026-12-08 (audit
 *     RK-01): the generic executor it named was deleted in Alpha17, so its
 *     stale artifacts are refused (`gate-list-drift`) instead of judged;
 *   - the CLI contract: `--json` document shape, the `--report <path>`
 *     artifact, the one-line stdout summary, relative-path resolution,
 *     usage errors, and one real process spawn.
 *
 * The artifacts here are programmatically constructed fixtures for the
 * checker's unit boundary, NOT evidence about the tree: no claim about P1 or
 * any production app is made or implied by this file.
 *
 * Threat model (explicit, not over-claimed): the artifact is TRUSTED BUILD
 * OUTPUT, not authenticated JSON. Fail-closed shape/canonical-spelling checks
 * and summary recomputation catch writer bugs, partial writes, structural
 * forgery and accidental exact-match bypasses; they cannot authenticate
 * provenance or detect a coherently forged artifact. That trust comes from the
 * build/CI pipeline and the evidence record (exact SHA, clean tree, artifact
 * hash), never from this checker.
 */

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import {
  type BrowserEntryGraphArtifact,
  type BrowserEntryGraphCore,
  BROWSER_ENTRY_GRAPH_KIND,
  BROWSER_ENTRY_GRAPH_SCHEMA_VERSION,
  browserEntryGraphGateListDigest,
  deriveBrowserEntryGraphSummary,
  evaluateBrowserEntryGraphArtifact,
  isBrowserEntryGraphAppRoot,
  isNormalizedBrowserEntryGraphModuleId,
  isNormalizedBrowserEntryGraphRelativePath,
  isNormalizedBrowserEntryGraphVirtualModuleId,
  serializeBrowserEntryGraphArtifact,
} from '../../packages/router/src/vite/internal/browser-entry-graph-artifact.ts';
import {
  type BrowserEntryGraphCheckerIo,
  runBrowserEntryGraphCheck,
} from './check-browser-entry-graph.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..');
const CHECKER_CLI = join(REPO_ROOT, 'tools', 'repo', 'check-browser-entry-graph.ts');
const TMP_PREFIX = join(REPO_ROOT, '.tmp-browser-entry-graph-check-');
const ELEMENT_PACKAGE_ROOT = 'packages/element';
const PRODUCER = { package: '@openelement/router', version: '0.0.0-checker-test' };

const temporaryRoots: string[] = [];

afterAll(async () => {
  for (const root of temporaryRoots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

async function makeTemporaryRoot(): Promise<string> {
  const root = await mkdtemp(TMP_PREFIX);
  temporaryRoots.push(root);
  return root;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Deterministic unit fixtures (checker boundary, not evidence)               */
/* ────────────────────────────────────────────────────────────────────────── */

const ENTRY_MODULE_ID = '\0virtual:open-client-entry';
const ENTRY_CHUNK = 'islands/client.js';
const RUNTIME_CHUNK = 'islands/element-runtime-ABC.js';
const ISLAND_CHUNK = 'islands/island-open-probe-ABC.js';
const ISLAND_MODULE_ID = 'www/app/islands/open-probe.tsx';
const LEAF_MODULE_ID = 'packages/element/src/internal/compiled/runtime/recipe.ts';
// Keep one historical v1 artifact to exercise rejection of the old table.
const RETIRED_EXECUTOR_ENTRY_IDS = [
  'packages/element/src/internal/compiled/runtime-program.ts',
  'packages/element/src/internal/compiled/runtime/fresh-dom.ts',
  'packages/element/src/internal/compiled/runtime/hydrate.ts',
  'packages/element/src/internal/compiled/runtime/program-kernel.ts',
] as const;
/** The pre-retirement digest (four-id table) — a stale artifact must be refused. */
const PRE_RETIREMENT_GATE_LIST_DIGEST =
  'sha256:db632836f1e28bbfd8f4b5c876bb4d8c1eceffe4ccdd25a90bff44c8548631b2';
const PARSED_ONLY_HONO_MODULE_ID = 'node_modules/hono/dist/helper/adapter/index.js';
const LOADED_HONO_MODULE_ID = 'node_modules/hono/dist/index.js';
const HONO_CORS_MODULE_ID = 'node_modules/hono/dist/middleware/cors/index.js';
const PARTS_MODULE_ID = 'packages/element/src/internal/compiled/runtime/parts.ts';
const SERIALIZER_MODULE_ID =
  'packages/element/src/internal/compiled/serializer/serialize-program.ts';
const AUTHORING_MODULE_ID = 'packages/element/src/index.ts';

/** The base core used by every unit fixture: entry + island + runtime shell. */
function makeCore(): BrowserEntryGraphCore {
  return {
    schemaVersion: BROWSER_ENTRY_GRAPH_SCHEMA_VERSION,
    kind: BROWSER_ENTRY_GRAPH_KIND,
    status: 'complete',
    producer: PRODUCER,
    app: { root: 'www', outDir: 'dist/client', base: '/' },
    element: { packageRoot: ELEMENT_PACKAGE_ROOT, version: '0.0.0-checker-test' },
    entry: { moduleId: ENTRY_MODULE_ID, chunkFile: ENTRY_CHUNK },
    islands: [
      {
        tag: 'open-probe',
        specifier: './app/islands/open-probe.tsx',
        moduleId: ISLAND_MODULE_ID,
        strategy: 'load',
        chunkFile: ISLAND_CHUNK,
      },
    ],
    chunks: [
      {
        file: ENTRY_CHUNK,
        isEntry: true,
        isDynamicEntry: false,
        facadeModuleId: ENTRY_MODULE_ID,
        imports: [RUNTIME_CHUNK],
        dynamicImports: [ISLAND_CHUNK],
        implicitlyLoadedBefore: [],
        modules: [
          { id: ENTRY_MODULE_ID, renderedLength: 120 },
          { id: LEAF_MODULE_ID, renderedLength: 64 },
        ],
      },
      {
        file: RUNTIME_CHUNK,
        isEntry: false,
        isDynamicEntry: false,
        facadeModuleId: null,
        imports: [],
        dynamicImports: [],
        implicitlyLoadedBefore: [],
        modules: [],
      },
      {
        file: ISLAND_CHUNK,
        isEntry: false,
        isDynamicEntry: true,
        facadeModuleId: ISLAND_MODULE_ID,
        imports: [RUNTIME_CHUNK],
        dynamicImports: [],
        implicitlyLoadedBefore: [],
        modules: [{ id: ISLAND_MODULE_ID, renderedLength: 240 }],
      },
    ],
    parsedModuleIds: [
      ENTRY_MODULE_ID,
      LEAF_MODULE_ID,
      ISLAND_MODULE_ID,
      PARSED_ONLY_HONO_MODULE_ID,
    ],
  };
}

/** Seal a core with the predicate summary the writer would store. */
function seal(core: BrowserEntryGraphCore): BrowserEntryGraphArtifact {
  const summary = deriveBrowserEntryGraphSummary(core);
  return {
    ...core,
    predicate: {
      gateListDigest: browserEntryGraphGateListDigest(),
      executorEntry: [],
      loadedViolations: summary.loadedViolations,
      parsedOnlyExecutorResidues: summary.parsedOnlyExecutorResidues,
      diagnostics: summary.diagnostics,
    },
  };
}

/** MET: the retired executor-entry table is empty; a Hono module is parsed but not loaded. */
function metArtifact(): BrowserEntryGraphArtifact {
  return seal(makeCore());
}

/** VIOLATED: a Hono module is rendered in the runtime chunk the entry/island load. */
function violatedArtifact(): BrowserEntryGraphArtifact {
  const core = makeCore();
  core.chunks[1]!.modules.push({ id: LOADED_HONO_MODULE_ID, renderedLength: 900 });
  return seal(core);
}

/** Report-only categories loaded (support/server-private/authoring): still MET. */
function reportOnlyArtifact(): BrowserEntryGraphArtifact {
  const core = makeCore();
  core.chunks[0]!.modules.push(
    { id: PARTS_MODULE_ID, renderedLength: 300 },
    { id: SERIALIZER_MODULE_ID, renderedLength: 400 },
    { id: AUTHORING_MODULE_ID, renderedLength: 200 },
  );
  return seal(core);
}

/** A structurally well-formed artifact with one chunk unreachable from the entry. */
function unreachableChunkArtifact(): BrowserEntryGraphArtifact {
  const core = makeCore();
  core.chunks.push({
    file: 'islands/orphan-XYZ.js',
    isEntry: false,
    isDynamicEntry: false,
    facadeModuleId: null,
    imports: [],
    dynamicImports: [],
    implicitlyLoadedBefore: [],
    modules: [],
  });
  return seal(core);
}

function withJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* IO capture                                                                */
/* ────────────────────────────────────────────────────────────────────────── */

interface CapturedRun {
  code: number;
  stdout: string;
  stderr: string;
}

async function runCheckerInProcess(
  argv: readonly string[],
  cwd: string = REPO_ROOT,
): Promise<CapturedRun> {
  let stdout = '';
  let stderr = '';
  const io: BrowserEntryGraphCheckerIo = {
    summary: (line) => (stdout += `${line}\n`),
    machine: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
    cwd,
  };
  const code = await runBrowserEntryGraphCheck(argv, io);
  return { code, stdout, stderr };
}

/** Output discipline: the passing human run's stdout is exactly one line. */
function summaryLines(stdout: string): string[] {
  return stdout.split('\n').filter((line) => line.length > 0);
}

async function writeArtifact(root: string, name: string, value: unknown): Promise<string> {
  const path = join(root, name);
  await writeFile(path, withJson(value), 'utf8');
  return path;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Canonical spelling / virtual-id validation (B3)                           */
/* ────────────────────────────────────────────────────────────────────────── */

test('the path validator rejects every non-canonical spelling (exact-match bypass)', () => {
  const valid = [
    'a/b.ts',
    'packages/element/src/internal/compiled/runtime-program.ts',
    'node_modules/@scope/pkg/dist/index.js',
    '.tmp-fixture/app/islands/x.tsx',
    '.vite/oe-browser-entry-graph.json',
    'pkg:@openelement/element/src/x.ts',
  ];
  for (const value of valid)
    expect(isNormalizedBrowserEntryGraphRelativePath(value), value).toBe(true);

  const invalid = [
    '',
    '.',
    '..',
    './a',
    '../a',
    'a//b',
    'a/./b',
    'a/../b',
    'a/',
    'a//',
    '/a',
    'C:/a',
    'C:\\a',
    'a\\b',
    'a?query',
    'a\u0000b',
    'a\u0001b',
    'a/b/',
  ];
  for (const value of invalid) {
    expect(isNormalizedBrowserEntryGraphRelativePath(value), value).toBe(false);
    expect(isNormalizedBrowserEntryGraphModuleId(value), value).toBe(false);
  }
});

test('an app root may be `.` — the installed-consumer case — while a module may not', () => {
  // A published consumer installs the app with no workspace file above it, so
  // `relative(workspaceRoot, root)` is empty and the only honest spelling of the
  // app root is `.`. Before this, the capture failed closed as
  // `app-root-outside-workspace` for every installed project, which made the
  // browser-entry graph undecidable exactly where it matters most.
  expect(isBrowserEntryGraphAppRoot('.')).toBe(true);
  expect(isBrowserEntryGraphAppRoot('www')).toBe(true);
  expect(isBrowserEntryGraphAppRoot('apps/saas')).toBe(true);

  // The module/id predicate is UNCHANGED: `.` is still not a file.
  expect(isNormalizedBrowserEntryGraphRelativePath('.')).toBe(false);

  // Everything that is wrong for a directory stays wrong for an app root.
  for (const value of ['', '..', '../x', './x', '/x', 'C:/x', 'a//b', 'a/']) {
    expect(isBrowserEntryGraphAppRoot(value), value).toBe(false);
  }
});

test('the virtual-id validator accepts only the frozen machine-independent schemes', () => {
  const valid = [
    '\0virtual:open-client-entry',
    '\0vite/preload-helper.js',
    '\0vite/modulepreload-polyfill.js',
    '\0rolldown/runtime.js',
    '\0empty-preact-rts',
    '\0oe-tailwind-components.js',
    '\0oe-style-asset:file:packages/ui/src/open-button.css',
    '\0oe-style-asset:file:packages/ui/src/open-button.css\0open-button',
  ];
  for (const value of valid)
    expect(isNormalizedBrowserEntryGraphVirtualModuleId(value), value).toBe(true);

  const encoded = `\0oe-style-asset:${Buffer.from(
    '/Users/machine/repo/packages/ui/src/open-button.css',
    'utf8',
  ).toString('base64url')}.js`;
  const invalid = [
    encoded, // the bundler's opaque, absolute-path-carrying spelling
    '\0oe-style-asset:file:../escape.css',
    '\0oe-style-asset:file:/abs/machine.css',
    '\0oe-style-asset:file:a//b.css',
    '\0oe-style-asset:file:packages/ui/src/open-button.css\0BAD TAG',
    '\0oe-unknown:<opaque>',
    '\0oe-compiled:L1VzZXJzL2Fic29sdXRl',
    '\0virtual:../../escape',
    '\0vite/../escape.js',
    '\0',
    'not-virtual',
  ];
  for (const value of invalid)
    expect(isNormalizedBrowserEntryGraphVirtualModuleId(value), value).toBe(false);
});

test('an artifact carrying the opaque style-asset id is malformed, not judged', async () => {
  const root = await makeTemporaryRoot();
  const legacyEncoded = `\0oe-style-asset:${Buffer.from(
    join(REPO_ROOT, 'packages', 'ui', 'src', 'open-button.css'),
    'utf8',
  ).toString('base64url')}.js`;
  const artifact = metArtifact();
  artifact.chunks[0]!.modules.push({ id: legacyEncoded, renderedLength: 12 });
  const path = await writeArtifact(root, 'legacy-style-id.json', artifact);
  // Run with a relative path so the only absolute spelling in the output would
  // have to come from the artifact itself.
  const human = await runCheckerInProcess([path.slice(REPO_ROOT.length + 1)]);
  expect(human.code, `${human.stdout}${human.stderr}`).toBe(2);
  // A failing check names the expectation on stderr; stdout stays a data channel.
  expect(human.stderr).toContain('malformed-artifact');
  // Neither the opaque id nor the machine path it encodes is echoed.
  expect(human.stderr).not.toContain(legacyEncoded);
  expect(human.stderr).not.toContain('/Users/');
  expect(human.stderr).not.toContain(REPO_ROOT);
});

test('a canonical decoded style-asset id is accepted and does not gate', () => {
  const artifact = metArtifact();
  artifact.chunks[0]!.modules.push({
    id: '\0oe-style-asset:file:packages/ui/src/open-button.css',
    renderedLength: 32,
  });
  const evaluation = evaluateBrowserEntryGraphArtifact(artifact);
  expect(evaluation.verdict).toBe('MET');
  expect(evaluation.violations).toEqual([]);
});

test('non-canonical spellings and unknown virtual schemes are malformed, never MET', () => {
  // Canonical spelling is a string comparison; a spelling that renders the same
  // module under a different string must fail the artifact closed.
  const nonCanonicalGate = metArtifact();
  nonCanonicalGate.chunks[1]!.modules.push({
    // Double slash: the non-canonical spelling is what must fail closed.
    id: 'packages//element/src/internal/compiled/runtime/recipe.ts',
    renderedLength: 900,
  });
  const nonCanonicalEvaluation = evaluateBrowserEntryGraphArtifact(nonCanonicalGate);
  expect(nonCanonicalEvaluation.verdict).toBe('UNPROVEN');
  expect(nonCanonicalEvaluation.reason).toBe('malformed-artifact');

  const unknownVirtual = metArtifact();
  unknownVirtual.chunks[0]!.modules.push({
    id: '\0oe-compiled:L1VzZXJzL2Fic29sdXRl',
    renderedLength: 8,
  });
  const unknownEvaluation = evaluateBrowserEntryGraphArtifact(unknownVirtual);
  expect(unknownEvaluation.verdict).toBe('UNPROVEN');
  expect(unknownEvaluation.reason).toBe('malformed-artifact');
});

/* ────────────────────────────────────────────────────────────────────────── */
/* Verdicts                                                                  */
/* ────────────────────────────────────────────────────────────────────────── */

test('a MET artifact exits 0, prints one summary line, and reports the picture via --report', async () => {
  const root = await makeTemporaryRoot();
  const artifactPath = await writeArtifact(root, 'met.json', metArtifact());

  const evaluation = evaluateBrowserEntryGraphArtifact(metArtifact());
  expect(evaluation.verdict).toBe('MET');
  // The retired executor-entry predicate contributes no residue; the parsed-only
  // Hono module is the report-only diagnostic this fixture carries.
  expect(evaluation.parsedOnlyExecutorResidues).toEqual([]);
  expect(evaluation.parsedOnlyHonoResidues).toContain(PARSED_ONLY_HONO_MODULE_ID);

  const reportPath = join(root, 'report.txt');
  const human = await runCheckerInProcess([artifactPath, '--report', reportPath]);
  expect(human.code, human.stderr).toBe(0);
  // Output discipline: the passing run's stdout is exactly one summary line.
  expect(summaryLines(human.stdout)).toHaveLength(1);
  expect(human.stdout).toContain('1 MET, 0 VIOLATED, 0 UNPROVEN');
  expect(human.stdout).toContain('this is not an app-completeness claim');
  // The detailed verdict picture (per-artifact lines, report-only diagnostics)
  // lives in the --report artifact, not on stdout.
  const reportText = await readFile(reportPath, 'utf8');
  expect(reportText).toContain('parsed-only hono residues');
  expect(reportText).toContain(PARSED_ONLY_HONO_MODULE_ID);
  expect(human.stdout).not.toContain('parsed-only hono residues');

  const json = await runCheckerInProcess(['--json', artifactPath]);
  expect(json.code).toBe(0);
  const report = JSON.parse(json.stdout) as {
    format: string;
    exitCode: number;
    summary: { met: number; violated: number; unproven: number };
    artifacts: Array<{ verdict: string; reason: string | null }>;
  };
  expect(report.format).toBe('openelement.browser-entry-graph-check/1');
  expect(report.exitCode).toBe(0);
  expect(report.summary).toEqual({ met: 1, violated: 0, unproven: 0 });
  expect(report.artifacts[0]).toMatchObject({ verdict: 'MET', reason: null });
});

test('a VIOLATED artifact exits 1 and names module, chunk and island attribution', async () => {
  const root = await makeTemporaryRoot();
  const artifactPath = await writeArtifact(root, 'violated.json', violatedArtifact());

  const evaluation = evaluateBrowserEntryGraphArtifact(violatedArtifact());
  expect(evaluation.verdict).toBe('VIOLATED');
  // The retired executor-entry predicate contributes no violation; the live
  // VIOLATED direction is the loaded Hono module.
  expect(evaluation.violations).toEqual([]);
  expect(evaluation.honoViolations).toHaveLength(1);
  expect(evaluation.honoViolations[0]).toMatchObject({
    moduleId: LOADED_HONO_MODULE_ID,
    chunkFile: RUNTIME_CHUNK,
    islands: ['open-probe'],
  });
  expect(evaluation.diagnostics.leafSurface).toContain(LEAF_MODULE_ID);

  const human = await runCheckerInProcess([artifactPath]);
  expect(human.code, human.stderr).toBe(1);
  // Failing artifacts name their modules on stderr; stdout stays a data channel.
  expect(human.stderr).toContain('VIOLATED');
  expect(human.stderr).toContain(LOADED_HONO_MODULE_ID);
  expect(human.stderr).toContain(RUNTIME_CHUNK);
  expect(human.stdout).toBe('');
});

test('report-only categories are reported via --report but never gate', async () => {
  const artifact = reportOnlyArtifact();
  const evaluation = evaluateBrowserEntryGraphArtifact(artifact);
  expect(evaluation.verdict).toBe('MET');
  expect(evaluation.violations).toEqual([]);
  expect(evaluation.diagnostics.executorSupport).toEqual([PARTS_MODULE_ID]);
  expect(evaluation.diagnostics.serverPrivate).toEqual([SERIALIZER_MODULE_ID]);
  expect(evaluation.diagnostics.authoring).toEqual([AUTHORING_MODULE_ID]);

  const root = await makeTemporaryRoot();
  const reportPath = join(root, 'report.txt');
  const human = await runCheckerInProcess([
    await writeArtifact(root, 'report-only.json', artifact),
    '--report',
    reportPath,
  ]);
  expect(human.code).toBe(0);
  const reportText = await readFile(reportPath, 'utf8');
  expect(reportText).toContain(PARTS_MODULE_ID);
  expect(reportText).toContain(SERIALIZER_MODULE_ID);
});

test.each([
  { chunk: RUNTIME_CHUNK, moduleId: LOADED_HONO_MODULE_ID },
  { chunk: ISLAND_CHUNK, moduleId: HONO_CORS_MODULE_ID },
  { chunk: 'islands/hono-lazy.js', moduleId: LOADED_HONO_MODULE_ID },
])('rejects rendered Hono in $chunk', async ({ chunk, moduleId }) => {
  const core = makeCore();
  let target = core.chunks.find((candidate) => candidate.file === chunk);
  if (!target) {
    core.chunks[0]!.dynamicImports.push(chunk);
    target = {
      file: chunk,
      isEntry: false,
      isDynamicEntry: true,
      facadeModuleId: moduleId,
      imports: [],
      dynamicImports: [],
      implicitlyLoadedBefore: [],
      modules: [],
    };
    core.chunks.push(target);
  }
  target.modules.push({ id: moduleId, renderedLength: 1024 });
  core.parsedModuleIds.push(moduleId);
  const root = await makeTemporaryRoot();
  const result = await runCheckerInProcess([
    await writeArtifact(root, 'loaded-hono.json', seal(core)),
  ]);
  expect(result.code, result.stderr).toBe(1);
  expect(result.stderr).toContain('VIOLATED');
  expect(result.stderr).toContain(moduleId);
});

test('implicitly loaded chunk edges count as loaded — they are never ignored', () => {
  // The runtime chunk is reachable ONLY through the entry's implicit edge (not
  // a static import, not a dynamic import). The evaluator must still walk it.
  const reachableCore = makeCore();
  reachableCore.chunks[0]!.imports = [];
  reachableCore.chunks[0]!.implicitlyLoadedBefore = [RUNTIME_CHUNK];
  reachableCore.chunks[2]!.imports = [];
  const metImplicit = seal(reachableCore);
  expect(evaluateBrowserEntryGraphArtifact(metImplicit).verdict).toBe('MET');

  const loadedCore = makeCore();
  loadedCore.chunks[0]!.imports = [];
  loadedCore.chunks[0]!.implicitlyLoadedBefore = [RUNTIME_CHUNK];
  loadedCore.chunks[2]!.imports = [];
  loadedCore.chunks[1]!.modules.push({ id: LOADED_HONO_MODULE_ID, renderedLength: 800 });
  const violatedImplicit = seal(loadedCore);
  const evaluation = evaluateBrowserEntryGraphArtifact(violatedImplicit);
  expect(evaluation.verdict).toBe('VIOLATED');
  expect(evaluation.honoViolations[0]!.moduleId).toBe(LOADED_HONO_MODULE_ID);
});

test('the retired executor-entry table is pinned: a pre-retirement artifact is drift, not a verdict', async () => {
  // The table RETIRED empty (audit RK-01, 2026-12-08). The digest is the claim's
  // revision marker: a checker from another revision must refuse to judge.
  expect(browserEntryGraphGateListDigest()).toBe(
    'sha256:03dcdea31677715bfa8151a4a863c250ee03f66ce7977a2fa8f8c76406e12601',
  );
  expect(browserEntryGraphGateListDigest()).not.toBe(PRE_RETIREMENT_GATE_LIST_DIGEST);
  const root = await makeTemporaryRoot();
  const artifact = metArtifact();
  artifact.predicate.gateListDigest = 'sha256:another-revision';
  const human = await runCheckerInProcess([await writeArtifact(root, 'drift.json', artifact)]);
  expect(human.code).toBe(2);
  expect(human.stderr).toContain('gate-list-drift');
});

test('an artifact written against the pre-retirement executor table is UNPROVEN, never MET', async () => {
  // A stale build artifact still carries the four deleted ids and the old
  // digest. The retired predicate cannot judge it (it named deleted modules, so
  // its MET would be vacuous); the drift guard refuses it instead.
  const root = await makeTemporaryRoot();
  const stale = metArtifact();
  stale.predicate.gateListDigest = PRE_RETIREMENT_GATE_LIST_DIGEST;
  stale.predicate.executorEntry = [...RETIRED_EXECUTOR_ENTRY_IDS];
  const stalePath = await writeArtifact(root, 'pre-retirement.json', stale);
  const human = await runCheckerInProcess(['--json', stalePath]);
  expect(human.code, human.stdout + human.stderr).toBe(2);
  const report = JSON.parse(human.stdout) as {
    artifacts: Array<{ verdict: string; reason: string | null }>;
  };
  expect(report.artifacts[0]).toMatchObject({
    verdict: 'UNPROVEN',
    reason: 'gate-list-drift',
  });

  // Even a forged artifact that keeps the NEW digest cannot smuggle the retired
  // ids back in: the table itself must be empty.
  const halfStale = metArtifact();
  halfStale.predicate.executorEntry = [...RETIRED_EXECUTOR_ENTRY_IDS];
  const halfStalePath = await writeArtifact(root, 'half-stale.json', halfStale);
  const halfHuman = await runCheckerInProcess(['--json', halfStalePath]);
  expect(halfHuman.code, halfHuman.stdout + halfHuman.stderr).toBe(2);
  expect(JSON.parse(halfHuman.stdout).artifacts[0]).toMatchObject({
    verdict: 'UNPROVEN',
    reason: 'gate-list-drift',
  });
});

/* ────────────────────────────────────────────────────────────────────────── */
/* Fail-closed input handling                                                */
/* ────────────────────────────────────────────────────────────────────────── */

test('missing, malformed and incomplete artifacts are UNPROVEN (exit 2)', async () => {
  const root = await makeTemporaryRoot();
  const malformedPath = join(root, 'malformed.json');
  await writeFile(malformedPath, '{"schemaVersion": 1,', 'utf8');
  const incomplete = {
    schemaVersion: BROWSER_ENTRY_GRAPH_SCHEMA_VERSION,
    kind: BROWSER_ENTRY_GRAPH_KIND,
    status: 'incomplete',
    reason: 'module-parsed-empty',
    diagnostics: ['module-parsed-empty'],
  };

  const cases: Array<[label: string, argv: string[], expectedReason: string]> = [
    ['missing file', [join(root, 'nowhere.json')], 'artifact-missing'],
    ['malformed JSON', [malformedPath], 'artifact-not-json'],
    [
      'incomplete capture',
      [await writeArtifact(root, 'incomplete.json', incomplete)],
      'artifact-incomplete',
    ],
    [
      'empty object',
      [await writeArtifact(root, 'empty-object.json', {})],
      'unsupported-schema-version',
    ],
    [
      'wrong kind',
      [await writeArtifact(root, 'kind.json', { schemaVersion: 1, kind: 'x', status: 'complete' })],
      'foreign-kind',
    ],
  ];
  for (const [label, argv, expectedReason] of cases) {
    const human = await runCheckerInProcess(argv);
    expect(human.code, `${label}: ${human.stdout}${human.stderr}`).toBe(2);
    expect(human.stderr, label).toContain('UNPROVEN');
    expect(human.stderr, label).toContain(expectedReason);
  }
});

test('an old incomplete executor-entry capture is still UNPROVEN with its reason intact', async () => {
  const root = await makeTemporaryRoot();
  const deadGateTable = {
    schemaVersion: BROWSER_ENTRY_GRAPH_SCHEMA_VERSION,
    kind: BROWSER_ENTRY_GRAPH_KIND,
    status: 'incomplete',
    reason: 'executor-gate-list-dead',
    diagnostics: ['unresolvable-entries:4'],
  };
  const path = await writeArtifact(root, 'dead-gate-table.json', deadGateTable);
  const human = await runCheckerInProcess([path]);
  expect(human.code, human.stderr).toBe(2);
  expect(human.stderr).toContain('UNPROVEN');
  expect(human.stderr).toContain('artifact-incomplete');
  expect(human.stderr).toContain('executor-gate-list-dead');
});

test('structurally untrustworthy artifacts are UNPROVEN, never MET', async () => {
  const root = await makeTemporaryRoot();

  const absoluteId = metArtifact();
  absoluteId.chunks[0]!.modules[0]!.id = '/abs/machine/path.ts';

  const dangling = metArtifact();
  dangling.chunks[0]!.imports.push('islands/not-emitted.js');

  const unparsedEntry = metArtifact();
  unparsedEntry.parsedModuleIds = unparsedEntry.parsedModuleIds.filter(
    (id) => id !== ENTRY_MODULE_ID,
  );

  const emptyChunks = metArtifact();
  emptyChunks.chunks = [];

  const ambiguousModule = metArtifact();
  ambiguousModule.chunks[2]!.modules.push({ id: ENTRY_MODULE_ID, renderedLength: 0 });

  const duplicatedIsland = metArtifact();
  duplicatedIsland.islands.push({ ...duplicatedIsland.islands[0]! });

  const missingEntryChunk = metArtifact();
  missingEntryChunk.entry.chunkFile = 'islands/not-emitted.js';

  const forgedSummary = metArtifact();
  // Claim a report-only module the chunk facts do not actually load: the
  // evaluator recomputes the summary and must catch the lie instead of
  // reporting MET.
  forgedSummary.predicate.diagnostics.authoring.push(AUTHORING_MODULE_ID);

  const facadeMissing = metArtifact();
  facadeMissing.chunks[2]!.facadeModuleId = 'www/app/islands/unrelated.tsx';

  const cases: Array<[label: string, artifact: unknown, expectedReason: string]> = [
    ['absolute module id', absoluteId, 'malformed-artifact'],
    ['dangling chunk edge', dangling, 'chunk-reference-dangling'],
    ['entry not parsed', unparsedEntry, 'entry-not-parsed'],
    ['empty chunk list', emptyChunks, 'malformed-artifact'],
    ['module in two chunks', ambiguousModule, 'module-chunk-ambiguous'],
    ['duplicate island tag', duplicatedIsland, 'malformed-artifact'],
    ['missing entry chunk', missingEntryChunk, 'entry-chunk-missing'],
    ['forged green summary', forgedSummary, 'predicate-summary-mismatch'],
    ['chunk facade not parsed', facadeMissing, 'chunk-facade-not-parsed'],
    ['unreachable chunk', unreachableChunkArtifact(), 'chunk-unreachable'],
  ];
  let index = 0;
  for (const [label, artifact, expectedReason] of cases) {
    const path = await writeArtifact(root, `forged-${index++}.json`, artifact);
    const human = await runCheckerInProcess([path]);
    expect(human.code, `${label}: ${human.stdout}${human.stderr}`).toBe(2);
    expect(human.stderr, label).toContain(expectedReason);
  }
});

test('evaluator never throws on non-artifact inputs', () => {
  const values: unknown[] = [
    null,
    undefined,
    0,
    'text',
    [],
    {},
    { schemaVersion: 2 },
    [{ status: 'complete' }],
  ];
  for (const value of values) {
    const evaluation = evaluateBrowserEntryGraphArtifact(value);
    expect(evaluation.verdict).toBe('UNPROVEN');
    expect(evaluation.reason).not.toBeNull();
  }
});

/* ────────────────────────────────────────────────────────────────────────── */
/* CLI contract                                                              */
/* ────────────────────────────────────────────────────────────────────────── */

test('usage errors are exit 2 (no vacuous pass), unknown flags are rejected', async () => {
  const empty = await runCheckerInProcess([]);
  expect(empty.code).toBe(2);
  expect(empty.stderr).toContain('no artifact supplied');
  expect(empty.stderr).toContain('usage:');

  const flag = await runCheckerInProcess(['--all']);
  expect(flag.code).toBe(2);
  expect(flag.stderr).toContain('unknown flag');

  const jsonOnly = await runCheckerInProcess(['--json']);
  expect(jsonOnly.code).toBe(2);
});

test('a proven violation dominates mixed inputs; unproven still blocks a green claim', async () => {
  const root = await makeTemporaryRoot();
  const metPath = await writeArtifact(root, 'mixed-met.json', metArtifact());
  const violatedPath = await writeArtifact(root, 'mixed-violated.json', violatedArtifact());
  const missingPath = join(root, 'mixed-missing.json');

  expect((await runCheckerInProcess([metPath, metPath])).code).toBe(0);
  expect((await runCheckerInProcess([metPath, missingPath])).code).toBe(2);
  const mixed = await runCheckerInProcess([metPath, violatedPath, missingPath]);
  expect(mixed.code).toBe(1);
  const report = JSON.parse(
    (await runCheckerInProcess(['--json', metPath, violatedPath, missingPath])).stdout,
  ) as {
    exitCode: number;
    summary: { met: number; violated: number; unproven: number };
  };
  expect(report.exitCode).toBe(1);
  expect(report.summary).toEqual({ met: 1, violated: 1, unproven: 1 });
});

test('the real CLI process resolves relative artifact paths and exits with the verdict', async () => {
  const root = await makeTemporaryRoot();
  const metPath = await writeArtifact(root, 'spawn-met.json', metArtifact());
  const relativePath = metPath.slice(REPO_ROOT.length + 1);

  const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
    (resolve) => {
      const child = spawn(process.execPath, [CHECKER_CLI, relativePath], { cwd: REPO_ROOT });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => (stdout += chunk));
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.on('exit', (code) => resolve({ code, stdout, stderr }));
    },
  );
  expect(result.code, result.stderr).toBe(0);
  // The real process honors output discipline too: one summary line on stdout.
  expect(summaryLines(result.stdout)).toHaveLength(1);
  expect(result.stdout).toContain('MET');
  expect(result.stdout).toContain('this is not an app-completeness claim');

  // Keep the serializer honest: an artifact written by this contract round-trips
  // through the checker without a schema surprise.
  await writeFile(metPath, serializeBrowserEntryGraphArtifact(metArtifact()), 'utf8');
  const roundTrip = await runCheckerInProcess([metPath]);
  expect(roundTrip.code).toBe(0);

  // pnpm appends a literal `--` separator to a `run <script> -- <args>` call;
  // the CLI must not treat it as an unknown flag (the documented
  // `browser-graph:check` script passes arguments through this way).
  const viaPackageScript = await runCheckerInProcess(['--', '--json', metPath]);
  expect(viaPackageScript.code, viaPackageScript.stderr).toBe(0);
  expect(JSON.parse(viaPackageScript.stdout)).toMatchObject({ exitCode: 0 });
});

test('checker output repeats no machine path beyond the caller-supplied artifact path', async () => {
  const root = await makeTemporaryRoot();
  const path = await writeArtifact(root, 'no-machine-path.json', metArtifact());
  const human = await runCheckerInProcess([path.slice(REPO_ROOT.length + 1)]);
  expect(human.code, human.stderr).toBe(0);
  // Every path the CHECKER introduces is normalized; the only absolute
  // spelling in a relative-path run is whatever the caller passed.
  expect(human.stdout).not.toContain(REPO_ROOT);
  expect(human.stdout).toContain('MET');
});

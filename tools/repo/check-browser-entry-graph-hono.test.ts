/**
 * check-browser-entry-graph-hono.test.ts — the browser dependency graph must
 * not introduce Hono.
 *
 * The project goal is explicit: 浏览器依赖图不得引入 Hono (the browser
 * dependency graph must not introduce Hono). The browser-graph guard is
 * `tools/repo/check-browser-entry-graph.ts`; its LIVE gating predicate is the
 * Hono-absence predicate. (The historical P1 executor-entry table RETIRED empty
 * on 2026-12-08, audit RK-01: the generic executor it named was deleted in
 * Alpha17, so a denylist of deleted modules could never fire. A pre-retirement
 * artifact is now refused as UNPROVEN `gate-list-drift`, never judged.) Before
 * this suite landed, a module that pulled `hono` into a browser-reachable chunk
 * was invisible to the guard.
 *
 * This suite pins the predicate at the guard's own boundary:
 *
 *   - a browser-reachable module that imports `hono` (bare, deep `hono/cors`,
 *     and a dynamic `import('hono')` chunk) must be reported and must exit
 *     non-zero;
 *   - a browser graph with no Hono module must still exit 0 (no false
 *     positive — the control that proves the fixtures below are structurally
 *     sound, so a rejection can only come from the Hono predicate);
 *   - the guard's existing checks stay intact (a stale pre-retirement artifact
 *     is UNPROVEN exit 2 — never a VIOLATED verdict — and a malformed artifact
 *     still exits 2);
 *   - the real repository tree carries no Hono import in the sources the
 *     browser graph is built from, so the real tree keeps passing.
 *
 * Input shape: the checker judges emitted `oe-browser-entry-graph.json`
 * artifacts, NOT a source tree — it takes artifact paths and nothing else. The
 * fixtures below are therefore synthetic artifacts built with the contract's
 * own `deriveBrowserEntryGraphSummary` sealing, exactly as the checker's
 * existing suite builds its unit fixtures. The "real tree" claim is pinned at
 * the source level (the last test) because the guard cannot be pointed at a
 * source tree at all.
 */

import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import {
  type BrowserEntryGraphArtifact,
  type BrowserEntryGraphCore,
  BROWSER_ENTRY_GRAPH_KIND,
  BROWSER_ENTRY_GRAPH_SCHEMA_VERSION,
  browserEntryGraphGateListDigest,
  deriveBrowserEntryGraphSummary,
  executorEntryModuleIds,
  serializeBrowserEntryGraphArtifact,
} from '../../packages/router/src/vite/internal/browser-entry-graph-artifact.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..');
const CHECKER_CLI = join(REPO_ROOT, 'tools', 'repo', 'check-browser-entry-graph.ts');

const temporaryRoots: string[] = [];

afterAll(async () => {
  for (const root of temporaryRoots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

async function makeTemporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'oe-browser-graph-hono-'));
  temporaryRoots.push(root);
  return root;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Fixtures — synthetic artifacts at the checker's own boundary              */
/* ────────────────────────────────────────────────────────────────────────── */

const ELEMENT_PACKAGE_ROOT = 'packages/element';
const PRODUCER = { package: '@openelement/router', version: '0.0.0-hono-guard-test' };

const ENTRY_MODULE_ID = '\0virtual:open-client-entry';
const ENTRY_CHUNK = 'islands/client.js';
const RUNTIME_CHUNK = 'islands/element-runtime-ABC.js';
const ISLAND_CHUNK = 'islands/island-open-probe-ABC.js';
const ISLAND_MODULE_ID = 'www/app/islands/open-probe.tsx';
const LEAF_MODULE_ID = 'packages/element/src/internal/compiled/runtime/recipe.ts';
/** The four ids the executor-entry table named before it retired empty (RK-01). */
const RETIRED_EXECUTOR_ENTRY_MODULE_IDS = [
  'packages/element/src/internal/compiled/runtime-program.ts',
  'packages/element/src/internal/compiled/runtime/fresh-dom.ts',
  'packages/element/src/internal/compiled/runtime/hydrate.ts',
  'packages/element/src/internal/compiled/runtime/program-kernel.ts',
] as const;
/** The digest pinned by the four-id table — what a pre-retirement write carries. */
const PRE_RETIREMENT_GATE_LIST_DIGEST =
  'sha256:db632836f1e28bbfd8f4b5c876bb4d8c1eceffe4ccdd25a90bff44c8548631b2';

/** What the router client build emits for `import { Hono } from 'hono'`. */
const HONO_BARE_MODULE_ID = 'node_modules/hono/dist/index.js';
/** What it emits for the deep import `hono/cors`. */
const HONO_CORS_MODULE_ID = 'node_modules/hono/dist/middleware/cors/index.js';
/** The chunk a dynamic `import('hono')` splits into. */
const HONO_LAZY_CHUNK = 'islands/hono-lazy-XYZ.js';

/** The real emitted shape: virtual client entry + island + runtime shell. */
function makeCore(): BrowserEntryGraphCore {
  return {
    schemaVersion: BROWSER_ENTRY_GRAPH_SCHEMA_VERSION,
    kind: BROWSER_ENTRY_GRAPH_KIND,
    status: 'complete',
    producer: PRODUCER,
    app: { root: 'www', outDir: 'dist/client', base: '/' },
    element: { packageRoot: ELEMENT_PACKAGE_ROOT, version: '0.0.0-hono-guard-test' },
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
    parsedModuleIds: [ENTRY_MODULE_ID, LEAF_MODULE_ID, ISLAND_MODULE_ID],
  };
}

/** Seal a core with the predicate summary the writer would store. */
function seal(core: BrowserEntryGraphCore): BrowserEntryGraphArtifact {
  const summary = deriveBrowserEntryGraphSummary(core);
  return {
    ...core,
    predicate: {
      gateListDigest: browserEntryGraphGateListDigest(),
      executorEntry: executorEntryModuleIds(core.element.packageRoot),
      loadedViolations: summary.loadedViolations,
      parsedOnlyExecutorResidues: summary.parsedOnlyExecutorResidues,
      diagnostics: summary.diagnostics,
    },
  };
}

/** The control: a browser graph with no Hono module anywhere. */
function honoFreeArtifact(): BrowserEntryGraphArtifact {
  return seal(makeCore());
}

/**
 * A static `import { Hono } from 'hono'` (and, identically at the artifact
 * level, `import * as Hono from 'hono'` — the artifact records resolved module
 * ids, not import forms) rendered into the entry chunk the browser loads.
 */
function staticHonoArtifact(): BrowserEntryGraphArtifact {
  const core = makeCore();
  core.chunks[0]!.modules.push({ id: HONO_BARE_MODULE_ID, renderedLength: 4096 });
  core.parsedModuleIds.push(HONO_BARE_MODULE_ID);
  return seal(core);
}

/** The deep import `hono/cors`, reached through an island chunk. */
function deepHonoArtifact(): BrowserEntryGraphArtifact {
  const core = makeCore();
  core.chunks[2]!.modules.push({ id: HONO_CORS_MODULE_ID, renderedLength: 1024 });
  core.parsedModuleIds.push(HONO_CORS_MODULE_ID);
  return seal(core);
}

/** A dynamic `import('hono')`: its own chunk, reachable over a dynamic edge. */
function dynamicHonoArtifact(): BrowserEntryGraphArtifact {
  const core = makeCore();
  core.chunks[0]!.dynamicImports.push(HONO_LAZY_CHUNK);
  core.chunks.push({
    file: HONO_LAZY_CHUNK,
    isEntry: false,
    isDynamicEntry: true,
    facadeModuleId: HONO_BARE_MODULE_ID,
    imports: [],
    dynamicImports: [],
    implicitlyLoadedBefore: [],
    modules: [{ id: HONO_BARE_MODULE_ID, renderedLength: 4096 }],
  });
  core.parsedModuleIds.push(HONO_BARE_MODULE_ID);
  return seal(core);
}

/**
 * A stale artifact written before the executor-entry table retired (audit
 * RK-01, 2026-12-08): it still carries the pre-retirement digest and the four
 * deleted ids, exactly like a `dist/` produced by an older revision. The guard
 * must REFUSE it as UNPROVEN `gate-list-drift`; it must never turn it into a
 * VIOLATED verdict (the retired predicate cannot judge deleted modules).
 */
function preRetirementExecutorEntryArtifact(): BrowserEntryGraphArtifact {
  const retiredEntryModuleId = RETIRED_EXECUTOR_ENTRY_MODULE_IDS[3];
  const core = makeCore();
  core.chunks[1]!.modules.push({ id: retiredEntryModuleId, renderedLength: 900 });
  core.parsedModuleIds.push(retiredEntryModuleId);
  const summary = deriveBrowserEntryGraphSummary(core);
  return {
    ...core,
    predicate: {
      gateListDigest: PRE_RETIREMENT_GATE_LIST_DIGEST,
      executorEntry: [...RETIRED_EXECUTOR_ENTRY_MODULE_IDS],
      loadedViolations: summary.loadedViolations,
      parsedOnlyExecutorResidues: summary.parsedOnlyExecutorResidues,
      diagnostics: summary.diagnostics,
    },
  };
}

/* ────────────────────────────────────────────────────────────────────────── */
/* The real CLI process                                                      */
/* ────────────────────────────────────────────────────────────────────────── */

interface CheckerRun {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runCheckerCli(args: readonly string[]): Promise<CheckerRun> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CHECKER_CLI, ...args], { cwd: REPO_ROOT });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('exit', (code) => resolve({ code, stdout, stderr }));
  });
}

async function writeArtifact(name: string, artifact: BrowserEntryGraphArtifact): Promise<string> {
  const root = await makeTemporaryRoot();
  const path = join(root, name);
  await writeFile(path, serializeBrowserEntryGraphArtifact(artifact), 'utf8');
  return path;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* The contract                                                              */
/* ────────────────────────────────────────────────────────────────────────── */

test('control: a browser graph with no Hono module still passes the guard', async () => {
  const artifactPath = await writeArtifact('hono-free.json', honoFreeArtifact());
  const run = await runCheckerCli([artifactPath]);
  // The control must stay green: it proves the fixtures below are structurally
  // sound, so any rejection there can only come from the Hono predicate.
  expect(run.code, `${run.stdout}${run.stderr}`).toBe(0);
  expect(run.stdout).toContain('MET');
});

test('a browser-reachable static `hono` import is reported and fails the guard', async () => {
  const artifactPath = await writeArtifact('hono-static.json', staticHonoArtifact());
  const run = await runCheckerCli([artifactPath]);
  const output = `${run.stdout}${run.stderr}`;
  expect(run.code, `expected VIOLATED (exit 1); got ${run.code}\n${output}`).toBe(1);
  expect(run.stderr, output).toContain('VIOLATED');
  expect(output, output).toMatch(/hono/iu);
});

test('a browser-reachable deep `hono/cors` import is reported and fails the guard', async () => {
  const artifactPath = await writeArtifact('hono-deep.json', deepHonoArtifact());
  const run = await runCheckerCli([artifactPath]);
  const output = `${run.stdout}${run.stderr}`;
  expect(run.code, `expected VIOLATED (exit 1); got ${run.code}\n${output}`).toBe(1);
  expect(run.stderr, output).toContain('VIOLATED');
  expect(output, output).toMatch(/hono/iu);
});

test('a browser-reachable dynamic `import("hono")` is reported and fails the guard', async () => {
  const artifactPath = await writeArtifact('hono-dynamic.json', dynamicHonoArtifact());
  const run = await runCheckerCli([artifactPath]);
  const output = `${run.stdout}${run.stderr}`;
  expect(run.code, `expected VIOLATED (exit 1); got ${run.code}\n${output}`).toBe(1);
  expect(run.stderr, output).toContain('VIOLATED');
  expect(output, output).toMatch(/hono/iu);
});

test('the guard keeps its existing checks: a stale executor-entry artifact exits 2, malformed exits 2', async () => {
  const stalePath = await writeArtifact(
    'pre-retirement-executor-entry.json',
    preRetirementExecutorEntryArtifact(),
  );
  const stale = await runCheckerCli([stalePath]);
  // The retired predicate cannot judge a deleted-module table: a stale artifact
  // is refused, and the refusal is never escalated into a VIOLATED verdict.
  expect(stale.code, `${stale.stdout}${stale.stderr}`).toBe(2);
  expect(stale.stderr).toContain('UNPROVEN');
  expect(stale.stderr).toContain('gate-list-drift');
  // Exit 2 (never the VIOLATED exit 1) is the verdict proof; the summary line
  // says it in words too, and stdout stays empty on a failing run.
  expect(stale.stderr).toContain('0 VIOLATED');
  expect(stale.stdout).toBe('');

  const root = await makeTemporaryRoot();
  const malformedPath = join(root, 'malformed.json');
  await writeFile(malformedPath, '{"schemaVersion": 1,', 'utf8');
  const malformed = await runCheckerCli([malformedPath]);
  expect(malformed.code, `${malformed.stdout}${malformed.stderr}`).toBe(2);
  expect(malformed.stderr).toContain('UNPROVEN');
});

/* ────────────────────────────────────────────────────────────────────────── */
/* The real tree                                                             */
/* ────────────────────────────────────────────────────────────────────────── */

/** `hono` or `hono/<subpath>` — never `@hono/*`, which is a different package. */
const HONO_SPECIFIER = String.raw`(?:from|import|require)\s*\(?\s*['"]hono(?:\/[^'"]*)?['"]`;

/** The sources the router client (browser) build composes its graph from. */
const BROWSER_SOURCE_ROOTS = [
  'packages/router/src/vite',
  'packages/element/src',
  'packages/protocol/src',
  'packages/ui/src',
];

test('the real tree carries no Hono import in the sources the browser graph is built from', async () => {
  const offenders: string[] = [];
  for (const relativeRoot of BROWSER_SOURCE_ROOTS) {
    const entries = await readdir(join(REPO_ROOT, relativeRoot), { recursive: true });
    for (const entry of entries) {
      const relativePath = `${relativeRoot}/${String(entry)}`;
      if (!/\.(?:ts|tsx|js|mjs|cjs)$/u.test(relativePath)) continue;
      if (relativePath.includes('/node_modules/')) continue;
      const source = await readFile(join(REPO_ROOT, relativePath), 'utf8');
      if (new RegExp(HONO_SPECIFIER, 'u').test(source)) offenders.push(relativePath);
    }
  }
  expect(offenders, `Hono reached browser-graph sources: ${offenders.join(', ')}`).toEqual([]);
});

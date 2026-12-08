import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  runStockBrowserMatrix,
  type StockBrowserMatrixDependencies,
} from './stock-browser-lifecycle.ts';
import {
  failures,
  freePort,
  recordUnrun,
  startStaticServer,
  type CheckRecord,
  type RowRecord,
  type StockApp,
} from './stock-consumer-support.ts';
import { assertDsdLinks } from './stock-shadow-ssr.ts';

const FIXTURE_DIR = fileURLToPath(new URL('.', import.meta.url));
const TEST_FILE = fileURLToPath(import.meta.url);
const DRIVER_URL = pathToFileURL(join(FIXTURE_DIR, 'run-stock-consumer.ts')).href;
const I5_CHECK = 'I5 three-engine stock-path lifecycle';
const ENGINES = ['chromium', 'firefox', 'webkit'] as const;
const SCENARIOS = ['missing-playwright', 'one-launch-failure', 'zero-engines', 'success'] as const;
type Scenario = (typeof SCENARIOS)[number];

interface Evidence {
  readonly scratch: string;
  readonly checks: CheckRecord[];
  readonly rows: RowRecord[];
  readonly failures: string[];
}

interface ControlResult {
  readonly status: number | null;
  readonly output: string;
  readonly evidence: Evidence;
  readonly events: string[];
  readonly scratchRemoved: boolean;
}

interface ControlGlobal {
  runBrowserMatrix: (app: StockApp) => Promise<void>;
  writeStockApp: (root: string) => StockApp;
}

function isScenario(value: string | undefined): value is Scenario {
  return SCENARIOS.includes(value as Scenario);
}

/**
 * Execute the REAL stock driver with only its heavy installation/build stages
 * replaced. The I5 module is also real; its narrow dependency seam supplies
 * deterministic Playwright/server/engine controls. No browser or network is
 * needed, while the driver's own evidence, cleanup and process.exitCode logic
 * remain under test.
 */
async function runControlChild(scenario: Scenario): Promise<void> {
  const events: string[] = [];
  let serverSequence = 0;
  const playwright = Object.fromEntries(
    ENGINES.map((engine) => [
      engine,
      {
        launch() {
          events.push(`launch:${engine}`);
          if (
            scenario === 'zero-engines' ||
            (scenario === 'one-launch-failure' && engine === 'firefox')
          ) {
            throw new Error(`control ${engine} launch failed`);
          }
          return {
            version: () => `control-${engine}`,
            close: () => {
              events.push(`browser:close:${engine}`);
              return Promise.resolve();
            },
          };
        },
      },
    ]),
  ) as unknown as typeof import('playwright');
  const dependencies: StockBrowserMatrixDependencies = {
    loadPlaywright: () => {
      events.push('playwright:load');
      if (scenario === 'missing-playwright') {
        return Promise.reject(new Error('control playwright missing'));
      }
      return Promise.resolve(playwright);
    },
    serve: () => {
      serverSequence += 1;
      const server = serverSequence;
      events.push(`server:start:${server}`);
      return Promise.resolve({
        url: `http://control.invalid:${server}`,
        close: () => {
          events.push(`server:close:${server}`);
          return Promise.resolve();
        },
      });
    },
    executeEngine: (engine) => {
      events.push(`engine:run:${engine}`);
      return Promise.resolve();
    },
  };
  const control: ControlGlobal = {
    runBrowserMatrix: (app) => runStockBrowserMatrix(app, dependencies),
    writeStockApp: (root) => {
      mkdirSync(root, { recursive: true });
      return {
        root,
        routeFile: join(root, 'routes/index.tsx'),
        islandFile: join(root, 'islands/stock-card.tsx'),
        leafKitRoot: join(root, 'node_modules/@acme/leaf-kit'),
        leafModuleFile: join(root, 'node_modules/@acme/leaf-kit/dist/leaf.js'),
        leafManifestFile: join(root, 'node_modules/@acme/leaf-kit/dist/manifest.js'),
        leafStyleFile: join(root, 'node_modules/@acme/leaf-kit/styles/leaf.css'),
      };
    },
  };
  (globalThis as typeof globalThis & { __oeI5Control?: ControlGlobal }).__oeI5Control = control;

  const supportUrl = pathToFileURL(join(FIXTURE_DIR, 'stock-consumer-support.ts')).href;
  const mocks = new Map<string, string>([
    [
      './stock-browser-lifecycle.ts',
      `export function runStockBrowserMatrix(app) {
        return globalThis.__oeI5Control.runBrowserMatrix(app);
      }`,
    ],
    [
      './stock-consumer-support.ts',
      `export * from ${JSON.stringify(supportUrl)};
       export function sha256File() { return 'control-sha256'; }
       export function writeStockApp(root) { return globalThis.__oeI5Control.writeStockApp(root); }
       export function installApp() {}
       export function backupInstalledPackage() {}`,
    ],
    [
      '../../../tools/release/consumer-packaged-shared.ts',
      'export function assertPackedTarballsFresh() {}',
    ],
    [
      './build-fixture.ts',
      `export function buildFixturePackage(scratch) {
        return {
          tarball: scratch + '/leaf-kit.tgz',
          tarballSha256: 'control-fixture-sha256',
          tarballFiles: [],
          manifest: { components: [{}] },
          packageRoot: scratch + '/leaf-kit'
        };
      }`,
    ],
    [
      './dev-rows.ts',
      `export function assertDevColdStartRow() {}
       export async function runDevRows() { return { port: 12345 }; }`,
    ],
    [
      './negative-matrix.ts',
      `export function assertUnusedBrokenPackageRow() {}
       export function runNegativeRows() {}`,
    ],
    ['./stock-declarations.ts', 'export function assertDeclarationRows() {}'],
    [
      './stock-app.ts',
      `export function assertDeclaredEntryRow() {}
       export function assertGreenBuild() {}
       export function assertInstallBoundary() {}
       export function assertNoHandWrittenAdapter() {}`,
    ],
    ['./stock-style-delivery.ts', 'export async function runStockStyleDeliveryRows() {}'],
  ]);
  const mockUrls = new Map(
    [...mocks.keys()].map((specifier, index) => [specifier, `oe-i5-control:${index}`]),
  );
  const mockSources = new Map(
    [...mocks].map(([specifier, source]) => [mockUrls.get(specifier)!, source]),
  );
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const mock = context.parentURL === DRIVER_URL ? mockUrls.get(specifier) : undefined;
      if (mock !== undefined) return { url: mock, shortCircuit: true };
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      const source = mockSources.get(url);
      if (source !== undefined) return { format: 'module', source, shortCircuit: true };
      return nextLoad(url, context);
    },
  });

  if (scenario === 'success') {
    recordUnrun('I3-optional-control', 'optional non-I5 capability remains UNRUN');
  }
  try {
    await import(DRIVER_URL);
  } finally {
    writeFileSync(process.env.OE_I5_CONTROL_EVENTS!, JSON.stringify(events));
  }
}

function runControl(scenario: Scenario): ControlResult {
  const sandbox = mkdtempSync(join(tmpdir(), 'oe-i5-control-test-'));
  const evidencePath = join(sandbox, 'evidence.json');
  const eventsPath = join(sandbox, 'events.json');
  try {
    const result = spawnSync(process.execPath, [TEST_FILE, scenario, '--evidence', evidencePath], {
      encoding: 'utf8',
      env: { ...process.env, OE_I5_CONTROL_EVENTS: eventsPath },
      timeout: 30_000,
    });
    const output = `${result.stdout}\n${result.stderr}`;
    assert.equal(result.error, undefined, output);
    assert.ok(existsSync(evidencePath), `the driver wrote no evidence\n${output}`);
    assert.ok(existsSync(eventsPath), `the control wrote no resource trace\n${output}`);
    const evidence = JSON.parse(readFileSync(evidencePath, 'utf8')) as Evidence;
    return {
      status: result.status,
      output,
      evidence,
      events: JSON.parse(readFileSync(eventsPath, 'utf8')) as string[],
      scratchRemoved: !existsSync(evidence.scratch),
    };
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}

function totals(evidence: Evidence, status: CheckRecord['status']): CheckRecord[] {
  return evidence.checks.filter((check) => check.name === I5_CHECK && check.status === status);
}

function assertFailedControl(result: ControlResult): void {
  assert.equal(result.status, 1, result.output);
  assert.equal(totals(result.evidence, 'PASS').length, 0, result.output);
  assert.equal(totals(result.evidence, 'FAIL').length, 1, result.output);
  assert.equal(result.scratchRemoved, true, 'the stock scratch directory was not removed');
}

if (isScenario(process.argv[2]) && process.env.OE_I5_CONTROL_EVENTS !== undefined) {
  await runControlChild(process.argv[2]);
} else {
  test('duplicate DSD links keep response data out of failure evidence', (t) => {
    const diagnostic = t.mock.method(console, 'error', () => undefined);
    const href = '/private.css?token=secret';
    const link = `<link rel="stylesheet" href="${href}" data-oe-static-styles />`;
    const html = `<template shadowrootmode="open">${link}${link}shadow-0</template>`;
    const start = failures.length;
    try {
      const message = 'the open page must deliver DSD stylesheet 1 exactly once';
      assert.throws(() => assertDsdLinks(html, 'open'), { message });
      assert.deepEqual(failures.slice(start), [message]);
      assert.equal(diagnostic.mock.callCount(), 0);
    } finally {
      failures.length = start;
    }
  });

  test('the browser server serves a snapshot of published fixture assets', async () => {
    const root = mkdtempSync(join(tmpdir(), 'oe-static-test-'));
    let server: Awaited<ReturnType<typeof startStaticServer>> | undefined;
    try {
      mkdirSync(join(root, 'shadow'));
      writeFileSync(join(root, 'index.html'), 'index');
      writeFileSync(join(root, 'live.html'), 'live');
      writeFileSync(join(root, 'shadow', 'index.html'), 'shadow');
      writeFileSync(join(root, 'app bundle.js'), 'script');
      server = await startStaticServer(root, await freePort(), {
        transformHtml: (html, pathname) => (pathname === '/live' ? html.toUpperCase() : html),
      });
      writeFileSync(join(root, 'index.html'), 'updated index');
      writeFileSync(join(root, 'unpublished.html'), 'unpublished');

      const assets = [
        ['/', 'index', 'text/html; charset=utf-8'],
        ['/live?v=1', 'LIVE', 'text/html; charset=utf-8'],
        ['/shadow/', 'shadow', 'text/html; charset=utf-8'],
        ['/app%20bundle.js', 'script', 'text/javascript; charset=utf-8'],
      ] as const;
      for (const [pathname, body, contentType] of assets) {
        const response: Response = await fetch(server.url + pathname);
        assert.equal(response.status, 200, pathname);
        assert.equal(response.headers.get('content-type'), contentType, pathname);
        assert.equal(await response.text(), body, pathname);
      }

      const missing = await fetch(server.url + '/unpublished');
      assert.equal(missing.status, 404);
      const invalid = await fetch(server.url + '/%');
      assert.equal(invalid.status, 400);
    } finally {
      await server?.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('I5 fails the stock process when Playwright is missing and preserves UNRUN evidence', () => {
    const result = runControl('missing-playwright');
    assertFailedControl(result);
    const unrun = result.evidence.checks.find(
      (check) => check.name === 'I5-three-engine' && check.status === 'UNRUN',
    );
    assert.ok(unrun, result.output);
    assert.match(unrun.detail, /control playwright missing/);
    assert.match(totals(result.evidence, 'FAIL')[0]!.detail, /control playwright missing/);
    assert.deepEqual(result.events, ['playwright:load']);
  });

  test('I5 fails for one required browser UNRUN after running and closing the others', () => {
    const result = runControl('one-launch-failure');
    assertFailedControl(result);
    const unrun = result.evidence.checks.filter((check) => check.status === 'UNRUN');
    assert.equal(unrun.length, 1, result.output);
    assert.equal(unrun[0]!.name, 'I5-browser-firefox');
    assert.match(unrun[0]!.detail, /control firefox launch failed/);
    assert.match(totals(result.evidence, 'FAIL')[0]!.detail, /2 of 3 engine\(s\) ran/);
    assert.deepEqual(
      result.events.filter((event) => event.startsWith('engine:run:')),
      ['engine:run:chromium', 'engine:run:webkit'],
    );
    assert.deepEqual(
      result.events.filter((event) => event.startsWith('browser:close:')),
      ['browser:close:chromium', 'browser:close:webkit'],
    );
    assert.deepEqual(
      result.events.filter((event) => event.startsWith('server:close:')),
      ['server:close:1', 'server:close:2'],
    );
  });

  test('I5 fails for 0/3 engines, retains every launch reason and closes both servers', () => {
    const result = runControl('zero-engines');
    assertFailedControl(result);
    assert.deepEqual(
      result.evidence.checks.filter((check) => check.status === 'UNRUN').map((check) => check.name),
      ENGINES.map((engine) => `I5-browser-${engine}`),
    );
    for (const engine of ENGINES) {
      assert.match(
        totals(result.evidence, 'FAIL')[0]!.detail,
        new RegExp(`control ${engine} launch failed`),
      );
    }
    assert.match(totals(result.evidence, 'FAIL')[0]!.detail, /0 of 3 engine\(s\) ran/);
    assert.equal(
      result.events.some((event) => event.startsWith('engine:run:')),
      false,
    );
    assert.deepEqual(
      result.events.filter((event) => event.startsWith('server:close:')),
      ['server:close:1', 'server:close:2'],
    );
  });

  test('I5 records its total PASS only for 3/3 and leaves optional UNRUN non-fatal', () => {
    const result = runControl('success');
    assert.equal(result.status, 0, result.output);
    assert.deepEqual(result.evidence.failures, []);
    assert.equal(totals(result.evidence, 'FAIL').length, 0, result.output);
    assert.equal(totals(result.evidence, 'PASS').length, 1, result.output);
    assert.match(totals(result.evidence, 'PASS')[0]!.detail, /^3 of 3 engine\(s\) ran/);
    assert.ok(
      result.evidence.checks.some(
        (check) => check.name === 'I3-optional-control' && check.status === 'UNRUN',
      ),
      'the optional UNRUN diagnostic was removed',
    );
    assert.deepEqual(
      result.events.filter((event) => event.startsWith('engine:run:')),
      ENGINES.map((engine) => `engine:run:${engine}`),
    );
    assert.deepEqual(
      result.events.filter((event) => event.startsWith('browser:close:')),
      ENGINES.map((engine) => `browser:close:${engine}`),
    );
    assert.deepEqual(
      result.events.filter((event) => event.startsWith('server:close:')),
      ['server:close:1', 'server:close:2'],
    );
    assert.equal(result.scratchRemoved, true, 'the stock scratch directory was not removed');
  });
}
